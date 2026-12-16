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
import shared_ai
from http.cookies import SimpleCookie, CookieError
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
DB_PATH = Path(os.environ.get("SOLVER_DB", BASE_DIR / "database.db"))

AUTH_SALT = "gdz_pro_salt_2026_"
DB_LOCK = threading.Lock()

def _now_str() -> str:
    return datetime.datetime.now().strftime("%d.%m.%Y %H:%M")


def _hash_pw(login, password, salt=None):
    salt=salt or secrets.token_hex(16)
    digest=hashlib.pbkdf2_hmac("sha256",password.encode(),bytes.fromhex(salt),600000)
    return "pbkdf2$"+salt+"$"+digest.hex()


def matches(user, password):
    if not user:
        return False
    saved=user["password_hash"]
    if saved.startswith("pbkdf2$"):
        return secrets.compare_digest(_hash_pw(user["login"],password,saved.split("$")[1]), saved)
    old=hashlib.sha256((AUTH_SALT+user["login"].lower()+":"+password).encode()).hexdigest()
    if saved.startswith("migration$"):
        _,salt,expected=saved.split("$")
        derived=hashlib.pbkdf2_hmac("sha256",old.encode(),bytes.fromhex(salt),600000)
        return secrets.compare_digest(derived.hex(),expected)
    return secrets.compare_digest(old,saved)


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

        c.executescript("""
        CREATE TABLE IF NOT EXISTS feed (
            id INTEGER PRIMARY KEY, uid INTEGER NOT NULL, digest TEXT NOT NULL,
            kind TEXT NOT NULL, title TEXT NOT NULL, task TEXT NOT NULL,
            answer TEXT NOT NULL, created TEXT NOT NULL, UNIQUE(uid,digest));
        CREATE INDEX IF NOT EXISTS by_owner ON feed(uid,id DESC);
        CREATE TABLE IF NOT EXISTS feedback (
            id INTEGER PRIMARY KEY, uid INTEGER NOT NULL, message TEXT NOT NULL,
            reply TEXT DEFAULT '', created TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS devices (
            uid INTEGER NOT NULL, device TEXT NOT NULL, seen TEXT NOT NULL,
            PRIMARY KEY(uid, device));
        """)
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

        initial=os.environ.get("SOLVER_INITIAL_DATA")
        if initial and not c.execute("SELECT 1 FROM users").fetchone():
            state=json.loads(initial)
            if state.get("format")!="solver-admin-v1" or not state.get("users"):
                raise ValueError("Invalid initial data")
            for u in state["users"]:
                if u["role"]!="admin" or not re.fullmatch(r"migration\$[0-9a-f]{32}\$[0-9a-f]{64}",u["verifier"]):
                    raise ValueError("Invalid admin record")
                c.execute("""INSERT INTO users(uid,login,password_hash,role,grade,hwid,banned,created_at,last_seen)
                             VALUES(:uid,:login,:verifier,:role,:grade,:hwid,:banned,:created_at,:last_seen)""",u)
            for k in defaults:
                if k in state["settings"]:
                    v=state["settings"][k]
                    c.execute("UPDATE settings SET v=? WHERE k=?",(str(int(v)) if isinstance(v,bool) else str(v),k))
        if not c.execute("SELECT 1 FROM users WHERE role='admin'").fetchone():
            name=os.environ.get("SOLVER_ADMIN","admin").lower()
            pw=os.environ.get("SOLVER_ADMIN_PASSWORD","")
            if not pw:
                c.commit()
                return
            if len(pw)<12:
                raise RuntimeError("SOLVER_ADMIN_PASSWORD must be at least 12 characters.")
            c.execute("INSERT INTO users(login,password_hash,role,created_at,last_seen) VALUES(?,?,'admin',?,?)",
                      (name,_hash_pw(name,pw),_now_str(),_now_str()))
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
        if not __import__("sys").stdout: return
        print(f"[{_now_str()}] {self.address_string()} {fmt % args}")

    def _send_json(self, data: Any, status: int = 200) -> None:
        token = data.pop("token", None)
        if "user" in data and isinstance(data["user"],dict):
            data["user"].update(via="password",hasPassword=True)
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        logout = self.path == "/api/auth/logout"
        if token or logout:
            secure = "; Secure" if os.getenv("RENDER") or self.headers.get("X-Forwarded-Proto")=="https" else ""
            lifetime = 0 if logout else 30*86400
            self.send_header("Set-Cookie",f"solver_session={token or ''}; Max-Age={lifetime}; Path=/; HttpOnly; SameSite=Lax{secure}")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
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
        try:
            jar=SimpleCookie(self.headers.get("Cookie",""))
            return jar["solver_session"].value if "solver_session" in jar else ""
        except CookieError:
            return ""

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.end_headers()

    def do_GET(self) -> None:
        path = urlparse(self.path).path

        types={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",
               ".js":"text/javascript; charset=utf-8",".svg":"image/svg+xml",
               ".woff2":"font/woff2",".webp":"image/webp"}
        root=(BASE_DIR/"portal").resolve()
        file=(root/("index.html" if path in ("/","/gdz") else path.lstrip("/"))).resolve()
        if file.is_relative_to(root) and file.suffix in types and file.is_file():
            content=file.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type",types[file.suffix])
            self.send_header("Content-Length",str(len(content)))
            self.send_header("Cache-Control","public, max-age=86400" if file.suffix in (".webp",".woff2",".svg") else "no-store")
            self.send_header("Content-Security-Policy","default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
            self.send_header("X-Content-Type-Options","nosniff")
            self.end_headers()
            self.wfile.write(content)
            return

        with DB_LOCK, _conn() as c:
            if path == "/api/public/config":
                st = get_settings(c)
                self._send_json({"ok": True, "serverMode": True, "signedIn": bool(get_user_by_token(c,self._get_token())), **st})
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

            if path in ("/api/feed","/api/feedback","/api/tools"):
                if not user:
                    return self._send_json({"error":"Войдите в аккаунт."},401)
                if path == "/api/tools":
                    return self._send_json({"subjects":shared_ai.CATALOG,"lessons":shared_ai.LESSONS})
                table="feed" if path=="/api/feed" else "feedback"
                rows=c.execute(f"SELECT * FROM {table} WHERE uid=? ORDER BY id DESC",(user["uid"],))
                return self._send_json({"items":[dict(r) for r in rows]})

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

                if path == "/api/admin/feedback":
                    rows=c.execute("SELECT f.*,u.login FROM feedback f JOIN users u ON u.uid=f.uid ORDER BY f.id DESC")
                    return self._send_json({"items":[dict(r) for r in rows]})
                if path == "/api/admin/users":
                    rows = c.execute(
                        "SELECT uid, login, role, grade, hwid, banned, created_at, last_seen, (SELECT count(*) FROM feed WHERE feed.uid=users.uid) AS solves, (SELECT group_concat(device) FROM devices WHERE devices.uid=users.uid) AS devices FROM users ORDER BY uid ASC"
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

    def solve_task(self,body):
        token=self._get_token()
        with DB_LOCK, _conn() as c:
            user=get_user_by_token(c,token)
            if not user:
                return self._send_json({"error":"Сеанс завершён."},401)
            uid=user["uid"]
            try:
                digest,kind,note,image,subject,tool=shared_ai.task(body)
            except ValueError as exc:
                return self._send_json({"error":str(exc)},400)
            row=c.execute("SELECT * FROM feed WHERE uid=? AND digest=?",(uid,digest)).fetchone()
            if row:
                return self._send_json({"item":dict(row),"cached":True})
        # The network call must not block moderation or other database work.
        try:
            title,answer=shared_ai.generate(kind,note,image,subject,tool)
        except (RuntimeError,ValueError) as exc:
            return self._send_json({"error":str(exc)},422)
        except Exception:
            return self._send_json({"error":"Не удалось обработать задание."},422)
        with DB_LOCK, _conn() as c:
            if not get_user_by_token(c,token):
                return self._send_json({"error":"Сеанс завершён."},401)
            c.execute("INSERT OR IGNORE INTO feed(uid,digest,kind,title,task,answer,created) VALUES(?,?,?,?,?,?,?)",
                      (uid,digest,kind,title,note,answer,_now_str()))
            c.commit()
            row=c.execute("SELECT * FROM feed WHERE uid=? AND digest=?",(uid,digest)).fetchone()
            return self._send_json({"item":dict(row)})

    def do_POST(self) -> None:
        if self.headers.get_content_type()!="application/json":
            return self._send_json({"error":"Требуется JSON."},415)
        try:
            self.handle_action()
        except (ValueError,TypeError,OverflowError,KeyError):
            self._send_json({"error":"Некорректные данные."},400)

    def handle_action(self):
        path = urlparse(self.path).path
        try:
            body = self._read_json()
        except Exception as e:
            self._send_json({"ok": False, "error": f"Некорректный JSON: {e}"}, 400)
            return

        if not isinstance(body,dict):
            raise ValueError()
        if path == "/api/solve":
            return self.solve_task(body)
        with DB_LOCK, _conn() as c:
            if path in ("/api/feed/delete","/api/feedback","/api/password"):
                user=get_user_by_token(c,self._get_token())
                if not user:
                    return self._send_json({"error":"Сеанс завершён."},401)
                if path=="/api/feed/delete":
                    c.execute("DELETE FROM feed WHERE uid=? AND id=?",(user["uid"],int(body["id"])))
                elif path=="/api/password":
                    new=str(body.get("new",""))
                    if len(new)<12 or not matches(user,str(body.get("old",""))):
                        return self._send_json({"error":"Проверьте текущий пароль. Новый должен содержать от 12 символов."},400)
                    c.execute("UPDATE users SET password_hash=? WHERE uid=?",(_hash_pw(user["login"],new),user["uid"]))
                    c.execute("DELETE FROM sessions WHERE uid=? AND token!=?",(user["uid"],self._get_token()))
                else:
                    msg=str(body.get("message","")).strip()
                    if not 1<=len(msg)<=2000:
                        raise ValueError()
                    c.execute("INSERT INTO feedback(uid,message,created) VALUES(?,?,?)",(user["uid"],msg,_now_str()))
                c.commit()
                return self._send_json({"ok":True})
            # 1. LOGIN
            if path == "/api/auth/login":
                login = str(body.get("login", "")).strip().lower()
                password = str(body.get("password", ""))
                hwid = str(body.get("hwid", "")).strip().upper()

                if not login or not password:
                    self._send_json({"ok": False, "error": "Введите логин и пароль"}, 400)
                    return

                u = c.execute("SELECT * FROM users WHERE login = ?", (login,)).fetchone()
                if not matches(u,password):
                    self._send_json({"ok": False, "error": "Неверный логин или пароль"}, 401)
                    return
                if u["banned"]:
                    self._send_json({"ok": False, "error": "Ваш аккаунт заблокирован администратором!"}, 403)
                    return

                st = get_settings(c)
                if not u["password_hash"].startswith("pbkdf2$"):
                    c.execute("UPDATE users SET password_hash=? WHERE uid=?",(_hash_pw(login,password),u["uid"]))
                if u["role"] != "admin" and st["requireHwid"]:
                    if not hwid:
                        raise ValueError()
                    if u["hwid"] and hwid and u["hwid"] != hwid:
                        self._send_json({
                            "ok": False,
                            "error": f"Аккаунт UID #{u['uid']} привязан к другому устройству ({u['hwid']})! Попросите админа сбросить HWID.",
                        }, 403)
                        return
                    if not u["hwid"] and hwid:
                        c.execute("UPDATE users SET hwid = ? WHERE uid = ?", (hwid, u["uid"]))

                now = _now_str()
                if hwid:
                    c.execute("INSERT OR REPLACE INTO devices(uid,device,seen) VALUES(?,?,?)",(u["uid"] if path.endswith("/login") else uid,hwid[:80],now))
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

                if login==os.getenv("SOLVER_ADMIN","admin").lower():
                    return self._send_json({"error":"Этот логин зарезервирован."},400)
                if not re.fullmatch(r"[a-zа-яё0-9_.-]{3,24}",login) or not grade.isdigit() or not 1<=int(grade)<=11:
                    self._send_json({"ok": False, "error": "Логин должен быть от 3 до 24 символов"}, 400)
                    return
                if len(password) < 8:
                    self._send_json({"ok": False, "error": "Пароль должен быть не короче 8 символов"}, 400)
                    return
                if login == "admin":
                    self._send_json({"ok": False, "error": "Этот логин зарезервирован!"}, 400)
                    return
                if c.execute("SELECT 1 FROM users WHERE login = ?", (login,)).fetchone():
                    self._send_json({"ok": False, "error": "Такой логин уже занят"}, 400)
                    return

                st = get_settings(c)
                key_row = None
                if st["requireHwid"]:
                    if not hwid: raise ValueError()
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
                if hwid:
                    c.execute("INSERT OR REPLACE INTO devices(uid,device,seen) VALUES(?,?,?)",(u["uid"] if path.endswith("/login") else uid,hwid[:80],now))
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
                self._send_json({"ok": False, "error": "Доступ только для администраторов"}, 403)
                return

            if path == "/api/admin/reply":
                reply=str(body.get("reply","")).strip()
                if not 1<=len(reply)<=2000: raise ValueError()
                c.execute("UPDATE feedback SET reply=? WHERE id=?",(reply,int(body.get("id",0))))
                c.commit()
                return self._send_json({"ok":True})
            if path == "/api/admin/users/create":
                login = str(body.get("login", "")).strip().lower()
                password = str(body.get("password", ""))
                grade = str(body.get("grade", "")).strip() or "7"
                hwid = str(body.get("hwid", "")).strip().upper()

                if not re.fullmatch(r"[a-z0-9_.\-]{3,24}", login):
                    self._send_json({"ok": False, "error": "Логин: 3–24 символа, только латиница, цифры и _ . -"}, 400)
                    return
                if len(password) < 8:
                    self._send_json({"ok": False, "error": "Пароль должен быть не короче 8 символов"}, 400)
                    return
                if login == "admin":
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
                new_ban = int(bool(body["banned"])) if "banned" in body else 1-int(target["banned"])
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
                for table in ("devices","feedback","feed"):
                    c.execute(f"DELETE FROM {table} WHERE uid=?",(uid,))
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


class PortalRedirect(BaseHTTPRequestHandler):
    """Keep the original address working without creating a second database."""
    def do_GET(self):
        self.send_response(302)
        self.send_header("Location", "https://reshatel-dz-gdz.reshai-online.workers.dev/")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_HEAD = do_GET

    def do_POST(self):
        body = json.dumps({"error": "Сайт переехал. Обнови страницу для перехода."}).encode()
        self.send_response(410)
        self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main() -> None:
    if os.environ.get("RENDER"):
        ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT","8080"))), PortalRedirect).serve_forever()
        return
    init_db()
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer((os.environ.get("SOLVER_HOST","0.0.0.0" if os.environ.get("RENDER") or "PORT" in os.environ else "127.0.0.1"), port), GDZServerHandler)
    local_ip = _get_local_ip()
    print("=" * 60)
    print("  СЕРВЕР РЕШАТЕЛЯ ДЗ + SQLITE БАЗА ЗАПУЩЕН!")
    print(f"  База данных:       {DB_PATH}")
    print(f"  На этом ПК:        http://127.0.0.1:{port}")
    if os.environ.get("SOLVER_HOST")=="0.0.0.0": print(f"  В Wi-Fi: http://{local_ip}:{port}")

    print("  Нажмите Ctrl+C чтобы остановить сервер.")
    print("=" * 60)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nСервер остановлен.")
        server.shutdown()


if __name__ == "__main__":
    main()
