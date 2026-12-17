import json
import os
import sys
import urllib.error
import urllib.request
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8000"))
GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1/interactions"
API_REVISION = "2026-05-20"
DEFAULT_MODELS = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"]


def load_env_key():
    env_key = os.environ.get("GEMINI_API_KEY", "").strip().strip('"').strip("'")
    if env_key:
        return env_key
    env_path = os.path.join(ROOT_DIR, ".env")
    if os.path.isfile(env_path):
        try:
            with open(env_path, "r", encoding="utf-8", errors="ignore") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    if k.strip() == "GEMINI_API_KEY":
                        return v.strip().strip('"').strip("'")
        except OSError:
            pass
    return ""


def call_gemini_interactions(api_key, model, payload):
    models_to_try = [model] + [m for m in DEFAULT_MODELS if m != model]
    last_err = None
    for candidate_model in models_to_try:
        req_body = dict(payload)
        req_body["model"] = candidate_model
        data_bytes = json.dumps(req_body).encode("utf-8")
        req = urllib.request.Request(
            GEMINI_ENDPOINT,
            data=data_bytes,
            headers={
                "Content-Type": "application/json",
                "Api-Revision": API_REVISION,
                "x-goog-api-key": api_key,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                raw = resp.read().decode("utf-8", "replace")
                return 200, json.loads(raw)
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", "replace")
            last_err = (e.code, err_body)
            # Retry alternate free-tier model only on model/availability errors
            if e.code in (400, 404, 429, 503) and candidate_model != models_to_try[-1]:
                continue
            return e.code, {"error": err_body}
        except Exception as exc:
            last_err = (502, str(exc))
            break
    code, msg = last_err or (502, "Upstream Gemini request failed")
    return code, {"error": msg}


class NestMateHandler(SimpleHTTPRequestHandler):
    def send_json(self, status, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def translate_path(self, path):
        # Always serve relative to ROOT_DIR regardless of caller cwd
        rel = SimpleHTTPRequestHandler.translate_path(self, path)
        return rel

    def end_headers(self):
        clean_path = getattr(self, "path", "").split("?", 1)[0].lower()
        if clean_path == "/" or clean_path.endswith((".html", ".js")):
            self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def do_GET(self):
        clean_path = self.path.split("?", 1)[0]
        if clean_path == "/favicon.ico":
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()
            return
        if clean_path in ("/.env", "/server.py") or clean_path.startswith("/.git"):
            self.send_error(HTTPStatus.FORBIDDEN, "Access denied")
            return
        if clean_path == "/api/gemini-status":
            key = load_env_key()
            self.send_json(
                200,
                {
                    "serverProxy": True,
                    "configured": bool(key),
                    "defaultModel": DEFAULT_MODELS[0],
                    "supportedModels": DEFAULT_MODELS,
                },
            )
            return
        super().do_GET()

    def do_POST(self):
        clean_path = self.path.split("?", 1)[0]
        if clean_path != "/api/gemini-chat":
            self.send_json(404, {"error": "Not found"})
            return

        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 512 * 1024:
            self.send_json(400, {"error": "Invalid request body size"})
            return

        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self.send_json(400, {"error": "Invalid JSON body"})
            return

        api_key = load_env_key()
        if not api_key:
            self.send_json(
                401,
                {
                    "error": "GEMINI_API_KEY is not configured in .env on the server.",
                    "needsKey": True,
                },
            )
            return

        user_input = body.get("input")
        if not user_input:
            self.send_json(400, {"error": "Missing input field"})
            return

        model = body.get("model") or DEFAULT_MODELS[0]
        if model not in DEFAULT_MODELS:
            model = DEFAULT_MODELS[0]

        payload = {
            "model": model,
            "input": user_input,
        }
        if body.get("system_instruction"):
            payload["system_instruction"] = body["system_instruction"]
        if body.get("previous_interaction_id"):
            payload["previous_interaction_id"] = body["previous_interaction_id"]

        status, result = call_gemini_interactions(api_key, model, payload)
        self.send_json(status, result)

    def log_message(self, format, *args):
        sys.stderr.write(f"[NestMate] {self.address_string()} - {format % args}\n")


if __name__ == "__main__":
    os.chdir(ROOT_DIR)
    handler = partial(NestMateHandler, directory=ROOT_DIR)
    httpd = ThreadingHTTPServer((HOST, PORT), handler)
    print(f"NestMate server running at http://localhost:{PORT} (proxy configured: {bool(load_env_key())})")
    httpd.serve_forever()
