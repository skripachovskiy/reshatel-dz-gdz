"""Render serves the portal itself. Only the JSON API uses the shared D1 Worker."""
import http.client
import json
import re
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler
from pathlib import Path


ROOT = Path(__file__).resolve().parent / "portal"
ORIGIN = "https://reshatel-dz-gdz.onrender.com"
WORKER = "reshatel-dz-gdz.reshai-online.workers.dev"
SESSION = "__Host-reshai"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".js": "text/javascript; charset=utf-8", ".webp": "image/webp",
         ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2"}
ASSETS = {"/" + p.relative_to(ROOT).as_posix(): p for p in ROOT.rglob("*")
          if p.is_file() and p.suffix in TYPES and p.resolve().is_relative_to(ROOT)}
ASSETS["/"] = ASSETS["/gdz"] = ASSETS["/index.html"]


class RenderPortal(BaseHTTPRequestHandler):
    def respond(self, code, body, mime="application/json", cookie=None):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store" if cookie or mime == "application/json" else "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def fail(self, code, message):
        self.respond(code, json.dumps({"error": message}).encode())

    def do_GET(self):
        path = self.path.partition("?")[0]
        if path.startswith("/api/"):
            return self.api()
        asset = ASSETS.get(path)
        if not asset:
            return self.fail(404, "Страница не найдена")
        self.respond(200, asset.read_bytes(), TYPES[asset.suffix])

    do_HEAD = do_GET

    def do_POST(self):
        if self.headers.get("Origin") != ORIGIN or self.headers.get("Sec-Fetch-Site") == "cross-site":
            return self.fail(403, "Открой сайт по адресу " + ORIGIN)
        if self.headers.get_content_type() != "application/json" or "Transfer-Encoding" in self.headers:
            return self.fail(415, "Ожидается JSON")
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]{1,8}", length) or int(length) > 12500000:
            return self.fail(413, "Слишком большой запрос")
        body = self.rfile.read(int(length))
        if len(body) != int(length):
            return self.fail(400, "Неполный запрос")
        self.api(body)

    def api(self, body=None):
        if not re.fullmatch(r"/api/[a-zA-Z0-9_/-]+", self.path.partition("?")[0]):
            return self.fail(404, "Нет такого запроса")
        headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
        if body is not None:
            headers.update({"Content-Type": "application/json", "Origin": "https://" + WORKER})
        device = self.headers.get("X-Device", "")
        if re.fullmatch(r"[\w-]{1,32}", device, re.ASCII):
            headers["X-Device"] = device
        try:
            session = SimpleCookie(self.headers.get("Cookie", "")).get(SESSION)
            if session and re.fullmatch("[a-f0-9]{64}", session.value):
                headers["Cookie"] = SESSION + "=" + session.value
        except CookieError:
            pass
        conn = http.client.HTTPSConnection(WORKER, timeout=155)
        try:
            conn.request("POST" if body is not None else "GET", self.path, body, headers)
            response = conn.getresponse()
            if response.headers.get_content_type() != "application/json" or 300 <= response.status < 400:
                return self.fail(502, "Сервер временно недоступен. Повтори попытку.")
            cookie = response.getheader("Set-Cookie", "")
            if not cookie.startswith(SESSION + "="):
                cookie = None
            data = response.read()
        except (OSError, http.client.HTTPException, ValueError):
            return self.fail(502, "Нет связи с сервером. Повтори попытку.")
        finally:
            conn.close()
        self.respond(response.status, data, cookie=cookie)

    def log_request(self, code="-", size="-"):
        self.log_message("%s %s %s", self.command, self.path.partition("?")[0], code)
