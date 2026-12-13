# -*- coding: utf-8 -*-
"""
Настоящий сервер и база данных (SQLite) для Решателя ДЗ / Своего ГДЗ.
Запуск: python server.py (или Запустить_Сервер.bat)
Работает на чистом Python 3.12 без установки сторонних библиотек!
Поддерживает переменную окружения PORT для деплоя на Render / Railway / VPS.
"""

from __future__ import annotations
from contextlib import contextmanager
import datetime
import hashlib
import json
import os
import re
import secrets
import socket
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent
HTML_FILE = BASE_DIR / "Решатель_ДЗ.html"
DB_PATH = BASE_DIR / "database.db"

AUTH_SALT = "gdz_pro_salt_2026_"
DB_LOCK = threading.Lock()

# Built-in admins (salted SHA-256 hashes — passwords are NOT stored in plain text)
ADMIN_SEED = [
    ("skripachovskiy", "e8b0daf039e932d3e12aede0209e3d5e042a209490fc19556caf1ad2b6724830"),
    ("kinder", "bf2fef5b9093f5e6d1fe1c6140e31a3f59459bcedc697cfcc223fb9a73d1d890"),
    ("rolton", "59f19f5c28f2e98468cfe51e421507fdff6ce68beeaeab292ddea001f4da5310"),
]


def _now_str() -> str:
    return datetime.datetime.now().strftime("%d.%m.%Y %H:%M")


def _hash_pw(login: str, password: str) -> str:
    return hashlib.sha256((AUTH_SALT + login.lower() + ":" + password).encode("utf-8")).hexdigest()


@contextmanager
def _conn() -> Iterator[sqlite3.Connection]:
    c = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    c.row_factory = sqlite3.Row
    try:
        yield c
    finally:
        c.close()


def init_db() -> None:
    with DB_LOCK, _conn() as c:
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                uid INTEGER PRIMARY KEY AUTOINCREMENT,
                login TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                grade TEXT DEFAULT '',
                hwid TEXT DEFAULT '',
                banned INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                last_seen TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                uid INTEGER NOT NULL,
                hwid TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY(uid) REFERENCES users(uid) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS hwid_keys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                key_code TEXT UNIQUE NOT NULL,
                bound_hwid TEXT DEFAULT '',
                note TEXT DEFAULT '',
                used_by_uid INTEGER,
                used_by_login TEXT DEFAULT '',
                created_by TEXT NOT NULL,
                created_at TEXT NOT NULL,
                revoked INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS textbooks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                subject TEXT NOT NULL,
                grades_json TEXT NOT NULL,
                title TEXT NOT NULL,
                authors TEXT NOT NULL,
                pub TEXT DEFAULT 'Наша база',
                style TEXT DEFAULT 'Добавлено администратором.',
                created_by TEXT DEFAULT 'admin'
            );

            CREATE TABLE IF NOT EXISTS exercises (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                book_subject TEXT NOT NULL,
                book_title TEXT NOT NULL,
                book_authors TEXT NOT NULL,
                chapter TEXT DEFAULT 'Наша база ГДЗ',
                num TEXT NOT NULL,
                topic TEXT DEFAULT 'Готовое решение',
                task TEXT DEFAULT '',
                solution_text TEXT DEFAULT '',
                img_data TEXT DEFAULT '',
                created_by TEXT DEFAULT 'admin',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                k TEXT PRIMARY KEY,
                v TEXT NOT NULL
            );
            """
        )

        # Seed default settings
        defaults = {
            "brandTitle": "Решатель ДЗ PRO",
            "brandSub": "15 предметов · Серверная база ГДЗ",
            "brandLogo": "🎓",
            "banner": "",
            "requireHwid": "0",
        }
        for k, v in defaults.items():
            c.execute("INSERT OR IGNORE INTO settings(k, v) VALUES (?, ?)", (k, v))

        # Seed admin accounts (skripachovskiy = UID 1, kinder = UID 2, rolton = UID 3)
        now = _now_str()
        for login, pw_hash in ADMIN_SEED:
            c.execute(
                """
                INSERT OR IGNORE INTO users(login, password_hash, role, grade, hwid, banned, created_at, last_seen)
                VALUES (?, ?, 'admin', 'ADMIN', '', 0, ?, ?)
                """,
                (login, pw_hash, now, now),
            )
            # If the login already existed as a regular user, promote it to admin
            c.execute(
                "UPDATE users SET role = 'admin', banned = 0 WHERE login = ? AND (role != 'admin' OR banned != 0)",
                (login,),
            )
        c.commit()


def get_settings(c: sqlite3.Connection) -> dict[str, Any]:
    rows = c.execute("SELECT k, v FROM settings").fetchall()
    d = {r["k"]: r["v"] for r in rows}
    return {
        "brandTitle": d.get("brandTitle", "Решатель ДЗ PRO"),
        "brandSub": d.get("brandSub", "15 предметов · Серверная база ГДЗ"),
        "brandLogo": d.get("brandLogo", "🎓"),
        "banner": d.get("banner", ""),
        "requireHwid": d.get("requireHwid", "0") == "1",
    }


def get_user_by_token(c: sqlite3.Connection, token: str) -> sqlite3.Row | None:
    if not token:
        return None
    row = c.execute(
        """
        SELECT u.* FROM sessions s
        JOIN users u ON u.uid = s.uid
        WHERE s.token = ?
        """,
        (token,),
    ).fetchone()
    if row and row["banned"]:
        return None
    return row


def build_public_bundle(c: sqlite3.Connection) -> dict[str, Any]:
    st = get_settings(c)
    books_rows = c.execute("SELECT * FROM textbooks ORDER BY id DESC").fetchall()
    ex_rows = c.execute("SELECT * FROM exercises ORDER BY id DESC").fetchall()

    books_map: dict[tuple[str, str, str], dict[str, Any]] = {}
    ordered_books: list[dict[str, Any]] = []

    for b in books_rows:
        key = (b["subject"], b["title"], b["authors"])
        try:
            grades = json.loads(b["grades_json"])
        except Exception:
            grades = [7]
        obj = {
            "id": b["id"],
            "subject": b["subject"],
            "grades": grades,
            "title": b["title"],
            "authors": b["authors"],
            "pub": b["pub"],
            "style": b["style"],
            "exercises": [],
        }
        books_map[key] = obj
        ordered_books.append(obj)

    for e in ex_rows:
        key = (e["book_subject"], e["book_title"], e["book_authors"])
        if key not in books_map:
            obj = {
                "id": None,
                "subject": e["book_subject"],
                "grades": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
                "title": e["book_title"],
                "authors": e["book_authors"],
                "pub": "Серверная база",
                "style": "Общая серверная база ГДЗ.",
                "exercises": [],
            }
            books_map[key] = obj
            ordered_books.append(obj)
        books_map[key]["exercises"].append(
            {
                "id": e["id"],
                "ch": e["chapter"],
                "num": e["num"],
                "topic": e["topic"],
                "task": e["task"],
                "solutionText": e["solution_text"],
                "img": e["img_data"],
                "createdBy": e["created_by"],
            }
        )

    return {
        "brandTitle": st["brandTitle"],
        "brandSub": st["brandSub"],
        "brandLogo": st["brandLogo"],
        "banner": st["banner"],
        "requireHwid": st["requireHwid"],
        "books": ordered_books,
    }


def _gen_key_code() -> str:
    h = secrets.token_hex(6).upper()
    return f"KEY-{h[0:4]}-{h[4:8]}-{h[8:12]}"


class GDZServerHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[{_now_str()}] {self.address_string()} {fmt % args}")

    def _send_json(self, data: Any, status: int = 200) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        if length > 25 * 1024 * 1024:  # 25 MB safety cap
            raise ValueError("Слишком большой запрос")
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw) if raw.strip() else {}

    def _get_token(self) -> str:
        auth = self.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            return auth[7:].strip()
        return ""

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:
        path = urlparse(self.path).path

        # Serve main frontend HTML
        if path in ("/", "/index.html", "/gdz"):
            if not HTML_FILE.exists():
                self.send_error(404, "Решатель_ДЗ.html not found")
                return
            content = HTML_FILE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(content)
            return

        with DB_LOCK, _conn() as c:
            if path == "/api/public/config":
                st = get_settings(c)
                self._send_json({"ok": True, "serverMode": True, **st})
                return

            token = self._get_token()
            user = get_user_by_token(c, token)

            if path == "/api/auth/me":
                if not user:
                    self._send_json({"ok": False, "error": "Не авторизован"}, 401)
                    return
                c.execute("UPDATE users SET last_seen = ? WHERE uid = ?", (_now_str(), user["uid"]))
                c.commit()
                self._send_json({
                    "ok": True,
                    "user": {
                        "uid": user["uid"],
                        "login": user["login"],
                        "role": user["role"],
                        "grade": user["grade"],
                        "hwid": user["hwid"],
                    },
                })
                return

            if path == "/api/data":
                if not user:
                    self._send_json({"ok": False, "error": "Требуется вход"}, 401)
                    return
                self._send_json({"ok": True, "bundle": build_public_bundle(c)})
                return

            # Admin-only GET endpoints
            if path.startswith("/api/admin/"):
                if not user or user["role"] != "admin":
                    self._send_json({"ok": False, "error": "Доступ только для администраторов"}, 403)
                    return

                if path == "/api/admin/users":
                    rows = c.execute(
                        "SELECT uid, login, role, grade, hwid, banned, created_at, last_seen FROM users ORDER BY uid ASC"
                    ).fetchall()
                    self._send_json({"ok": True, "users": [dict(r) for r in rows]})
                    return

                if path == "/api/admin/keys":
                    rows = c.execute(
                        "SELECT * FROM hwid_keys ORDER BY id DESC"
                    ).fetchall()
                    self._send_json({"ok": True, "keys": [dict(r) for r in rows]})
                    return

        self._send_json({"ok": False, "error": "Not found"}, 404)

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        try:
            body = self._read_json()
        except Exception as e:
            self._send_json({"ok": False, "error": f"Некорректный JSON: {e}"}, 400)
            return

        with DB_LOCK, _conn() as c:
            # 1. LOGIN
            if path == "/api/auth/login":
                login = str(body.get("login", "")).strip().lower()
                password = str(body.get("password", ""))
                hwid = str(body.get("hwid", "")).strip().upper()

                if not login or not password:
                    self._send_json({"ok": False, "error": "Введите логин и пароль"}, 400)
                    return

                u = c.execute("SELECT * FROM users WHERE login = ?", (login,)).fetchone()
                if not u or u["password_hash"] != _hash_pw(login, password):
                    self._send_json({"ok": False, "error": "Неверный логин или пароль"}, 401)
                    return
                if u["banned"]:
                    self._send_json({"ok": False, "error": "Ваш аккаунт заблокирован администратором!"}, 403)
                    return

                st = get_settings(c)
                # Enforce HWID lock for regular users
                if u["role"] != "admin":
                    if u["hwid"] and hwid and u["hwid"] != hwid:
                        self._send_json({
                            "ok": False,
                            "error": f"Аккаунт UID #{u['uid']} привязан к другому устройству ({u['hwid']})! Попросите админа сбросить HWID.",
                        }, 403)
                        return
                    if not u["hwid"] and hwid:
                        c.execute("UPDATE users SET hwid = ? WHERE uid = ?", (hwid, u["uid"]))

                now = _now_str()
                token = secrets.token_hex(32)
                c.execute("INSERT INTO sessions(token, uid, hwid, created_at) VALUES (?, ?, ?, ?)", (token, u["uid"], hwid, now))
                c.execute("UPDATE users SET last_seen = ? WHERE uid = ?", (now, u["uid"]))
                c.commit()
                self._send_json({
                    "ok": True,
                    "token": token,
                    "user": {
                        "uid": u["uid"],
                        "login": u["login"],
                        "role": u["role"],
                        "grade": u["grade"],
                        "hwid": u["hwid"] or hwid,
                    },
                    "bundle": build_public_bundle(c),
                })
                return

            # 2. REGISTER
            if path == "/api/auth/register":
                login = str(body.get("login", "")).strip().lower()
                password = str(body.get("password", ""))
                grade = str(body.get("grade", "7")).strip()
                hwid = str(body.get("hwid", "")).strip().upper()
                key_code = str(body.get("licenseKey", "")).strip().upper()

                if len(login) < 3 or len(login) > 24:
                    self._send_json({"ok": False, "error": "Логин должен быть от 3 до 24 символов"}, 400)
                    return
                if len(password) < 4:
                    self._send_json({"ok": False, "error": "Пароль должен быть не короче 4 символов"}, 400)
                    return
                if login in ("skripachovskiy", "kinder", "admin"):
                    self._send_json({"ok": False, "error": "Этот логин зарезервирован!"}, 400)
                    return
                if c.execute("SELECT 1 FROM users WHERE login = ?", (login,)).fetchone():
                    self._send_json({"ok": False, "error": "Такой логин уже занят"}, 400)
                    return

                st = get_settings(c)
                key_row = None
                if st["requireHwid"]:
                    if not key_code:
                        self._send_json({"ok": False, "error": "Для регистрации нужен ключ доступа! Скопируй свой HWID и получи ключ у админа."}, 403)
                        return
                    key_row = c.execute("SELECT * FROM hwid_keys WHERE key_code = ?", (key_code,)).fetchone()
                    if not key_row or key_row["revoked"]:
                        self._send_json({"ok": False, "error": "Неверный или отозванный ключ активации!"}, 403)
                        return
                    if key_row["used_by_uid"] is not None:
                        self._send_json({"ok": False, "error": "Этот ключ уже был использован другим аккаунтом!"}, 403)
                        return
                    if key_row["bound_hwid"] and key_row["bound_hwid"] != hwid:
                        self._send_json({"ok": False, "error": f"Этот ключ выдан для другого HWID ({key_row['bound_hwid']})!"}, 403)
                        return

                now = _now_str()
                cur = c.execute(
                    """
                    INSERT INTO users(login, password_hash, role, grade, hwid, banned, created_at, last_seen)
                    VALUES (?, ?, 'user', ?, ?, 0, ?, ?)
                    """,
                    (login, _hash_pw(login, password), grade, hwid, now, now),
                )
                uid = cur.lastrowid
                if key_row:
                    c.execute(
                        "UPDATE hwid_keys SET used_by_uid = ?, used_by_login = ?, bound_hwid = ? WHERE id = ?",
                        (uid, login, key_row["bound_hwid"] or hwid, key_row["id"]),
                    )
                token = secrets.token_hex(32)
                c.execute("INSERT INTO sessions(token, uid, hwid, created_at) VALUES (?, ?, ?, ?)", (token, uid, hwid, now))
                c.commit()
                self._send_json({
                    "ok": True,
                    "token": token,
                    "user": {"uid": uid, "login": login, "role": "user", "grade": grade, "hwid": hwid},
                    "bundle": build_public_bundle(c),
                })
                return

            # 3. LOGOUT
            if path == "/api/auth/logout":
                token = self._get_token()
                if token:
                    c.execute("DELETE FROM sessions WHERE token = ?", (token,))
                    c.commit()
                self._send_json({"ok": True})
                return

            # All admin POST endpoints require valid admin session
            token = self._get_token()
            user = get_user_by_token(c, token)
            if not user or user["role"] != "admin":
                self._send_json({"ok": False, "error": "Доступ только для администраторов (skripachovskiy / kinder)"}, 403)
                return

            if path == "/api/admin/users/create":
                login = str(body.get("login", "")).strip().lower()
                password = str(body.get("password", ""))
                grade = str(body.get("grade", "")).strip() or "7"
                hwid = str(body.get("hwid", "")).strip().upper()

                if not re.fullmatch(r"[a-z0-9_.\-]{3,24}", login):
                    self._send_json({"ok": False, "error": "Логин: 3–24 символа, только латиница, цифры и _ . -"}, 400)
                    return
                if len(password) < 4:
                    self._send_json({"ok": False, "error": "Пароль должен быть не короче 4 символов"}, 400)
                    return
                if login in ("skripachovskiy", "kinder", "admin"):
                    self._send_json({"ok": False, "error": "Этот логин зарезервирован!"}, 400)
                    return
                if c.execute("SELECT 1 FROM users WHERE login = ?", (login,)).fetchone():
                    self._send_json({"ok": False, "error": "Такой логин уже занят"}, 400)
                    return

                now = _now_str()
                cur = c.execute(
                    """
                    INSERT INTO users(login, password_hash, role, grade, hwid, banned, created_at, last_seen)
                    VALUES (?, ?, 'user', ?, ?, 0, ?, ?)
                    """,
                    (login, _hash_pw(login, password), grade, hwid, now, now),
                )
                c.commit()
                self._send_json({
                    "ok": True,
                    "uid": cur.lastrowid,
                    "login": login,
                    "grade": grade,
                    "hwid": hwid,
                    "created_by": user["login"],
                })
                return

            if path == "/api/admin/users/ban":
                uid = int(body.get("uid", 0))
                target = c.execute("SELECT role, banned FROM users WHERE uid = ?", (uid,)).fetchone()
                if not target or target["role"] == "admin":
                    self._send_json({"ok": False, "error": "Нельзя заблокировать администратора"}, 400)
                    return
                new_ban = 0 if target["banned"] else 1
                c.execute("UPDATE users SET banned = ? WHERE uid = ?", (new_ban, uid))
                if new_ban:
                    c.execute("DELETE FROM sessions WHERE uid = ?", (uid,))
                c.commit()
                self._send_json({"ok": True, "banned": bool(new_ban)})
                return

            if path == "/api/admin/users/reset-hwid":
                uid = int(body.get("uid", 0))
                c.execute("UPDATE users SET hwid = '' WHERE uid = ? AND role != 'admin'", (uid,))
                c.commit()
                self._send_json({"ok": True})
                return

            if path == "/api/admin/users/delete":
                uid = int(body.get("uid", 0))
                target = c.execute("SELECT role FROM users WHERE uid = ?", (uid,)).fetchone()
                if not target or target["role"] == "admin":
                    self._send_json({"ok": False, "error": "Нельзя удалить администратора"}, 400)
                    return
                c.execute("DELETE FROM sessions WHERE uid = ?", (uid,))
                c.execute("DELETE FROM users WHERE uid = ?", (uid,))
                c.commit()
                self._send_json({"ok": True})
                return

            if path == "/api/admin/keys/create":
                bound_hwid = str(body.get("hwid", "")).strip().upper()
                note = str(body.get("note", "")).strip() or "Ученик"
                key_code = _gen_key_code()
                c.execute(
                    """
                    INSERT INTO hwid_keys(key_code, bound_hwid, note, created_by, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (key_code, bound_hwid, note, user["login"], _now_str()),
                )
                c.commit()
                self._send_json({"ok": True, "key_code": key_code, "bound_hwid": bound_hwid, "note": note})
                return

            if path == "/api/admin/keys/revoke":
                key_id = int(body.get("id", 0))
                c.execute("DELETE FROM hwid_keys WHERE id = ?", (key_id,))
                c.commit()
                self._send_json({"ok": True})
                return

            if path == "/api/admin/books/add":
                subject = str(body.get("subject", "Математика")).strip()
                grades = body.get("grades", [7])
                title = str(body.get("title", "")).strip()
                authors = str(body.get("authors", "")).strip()
                style = str(body.get("style", "Добавлено администратором.")).strip()
                if not title or not authors:
                    self._send_json({"ok": False, "error": "Укажите название и авторов"}, 400)
                    return
                c.execute(
                    """
                    INSERT INTO textbooks(subject, grades_json, title, authors, pub, style, created_by)
                    VALUES (?, ?, ?, ?, 'Серверная база', ?, ?)
                    """,
                    (subject, json.dumps(grades), title, authors, style, user["login"]),
                )
                c.commit()
                self._send_json({"ok": True, "bundle": build_public_bundle(c)})
                return

            if path == "/api/admin/exercises/add":
                c.execute(
                    """
                    INSERT INTO exercises(book_subject, book_title, book_authors, chapter, num, topic, task, solution_text, img_data, created_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(body.get("book_subject", "")),
                        str(body.get("book_title", "")),
                        str(body.get("book_authors", "")),
                        str(body.get("chapter", "Наша база ГДЗ")),
                        str(body.get("num", "")).strip(),
                        str(body.get("topic", "Готовое решение")),
                        str(body.get("task", "")),
                        str(body.get("solutionText", "")),
                        str(body.get("img", "")),
                        user["login"],
                        _now_str(),
                    ),
                )
                c.commit()
                self._send_json({"ok": True, "bundle": build_public_bundle(c)})
                return

            if path == "/api/admin/exercises/delete":
                ex_id = int(body.get("id", 0))
                c.execute("DELETE FROM exercises WHERE id = ?", (ex_id,))
                c.commit()
                self._send_json({"ok": True, "bundle": build_public_bundle(c)})
                return

            if path == "/api/admin/settings":
                for k in ("brandTitle", "brandSub", "brandLogo", "banner"):
                    if k in body:
                        c.execute("INSERT OR REPLACE INTO settings(k, v) VALUES (?, ?)", (k, str(body[k])))
                if "requireHwid" in body:
                    c.execute("INSERT OR REPLACE INTO settings(k, v) VALUES ('requireHwid', ?)", ("1" if body["requireHwid"] else "0",))
                c.commit()
                self._send_json({"ok": True, "bundle": build_public_bundle(c)})
                return

        self._send_json({"ok": False, "error": "Endpoint not found"}, 404)


def _get_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def main() -> None:
    init_db()
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("0.0.0.0", port), GDZServerHandler)
    local_ip = _get_local_ip()
    print("=" * 60)
    print("  СЕРВЕР РЕШАТЕЛЯ ДЗ + SQLITE БАЗА ЗАПУЩЕН!")
    print(f"  База данных:       {DB_PATH}")
    print(f"  На этом ПК:        http://127.0.0.1:{port}")
    print(f"  В Wi-Fi / локалке: http://{local_ip}:{port}")
    print("  Админы в базе:     skripachovskiy (UID #1), kinder (UID #2)")
    print("  Нажмите Ctrl+C чтобы остановить сервер.")
    print("=" * 60)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nСервер остановлен.")
        server.shutdown()


if __name__ == "__main__":
    main()
