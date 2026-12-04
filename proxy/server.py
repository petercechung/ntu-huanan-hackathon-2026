#!/usr/bin/env python3
"""Team LLM proxy for the hackathon.

One shared endpoint in front of Amazon Bedrock so the whole team stays under the
1 request/second limit of the AWS sandbox:

  * global rate limiter (default 1 req/s, never above 1)
  * response cache (memory + disk) so repeated demo calls cost nothing
  * automatic mock fallback when there are no AWS credentials, boto3 is missing,
    Bedrock errors, or the queue wait is too long -> the demo never freezes on stage
  * optional shared token (X-Team-Token) for when the proxy is exposed via a tunnel

Run:   python3 proxy/server.py            (reads proxy/.env if present)
Call:  POST /v1/chat  {"system": "...", "prompt": "...", "mock_key": "ask-first.report"}
       GET  /health
Only the standard library is required; boto3 is needed for real Bedrock calls.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip().removeprefix("export ").strip()
        value = value.strip().strip('"').strip("'")
        if value:
            os.environ[key] = value  # .env wins over the shell, so freshly pasted AWS creds are used


load_env(Path(os.environ.get("PROXY_ENV_FILE", HERE / ".env")))

HOST = os.environ.get("PROXY_HOST", "127.0.0.1")
PORT = int(os.environ.get("PROXY_PORT", "8787"))
RPS = min(float(os.environ.get("BEDROCK_RPS", "1")), 1.0)  # hard cap: rules say <= 1 req/s
MIN_INTERVAL = (1.0 / RPS if RPS > 0 else 1.0) * 1.1  # 10% margin so clock jitter never exceeds 1 req/s
MAX_QUEUE_WAIT = float(os.environ.get("MAX_QUEUE_WAIT", "8"))  # seconds before falling back to mock
READ_TIMEOUT = float(os.environ.get("BEDROCK_READ_TIMEOUT", "15"))  # queue 8 + read 15 < browser 25
MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "us.anthropic.claude-sonnet-4-5-20250929-v1:0")
REGION = os.environ.get("AWS_REGION", os.environ.get("AWS_DEFAULT_REGION", "us-east-1"))
FORCE_MOCK = os.environ.get("MOCK", "0") == "1"
TEAM_TOKEN = os.environ.get("PROXY_TOKEN", "")
# Comma-separated list; "*" allows any origin. Default: local dev only; add the deployed site in proxy/.env.
ALLOW_ORIGINS = [o.strip() for o in os.environ.get(
    "ALLOW_ORIGINS",
    "http://127.0.0.1:8771,http://localhost:8771,http://127.0.0.1:8772,http://localhost:8772,https://ntu-huanan-hackathon-2026.peter-genius1.workers.dev,null",
).split(",") if o.strip()]
# Models the client may request; anything else uses MODEL_ID.
ALLOWED_MODELS = {m.strip() for m in os.environ.get("ALLOWED_MODELS", "").split(",") if m.strip()} | {MODEL_ID}
CACHE_DIR = HERE / "cache"
MOCK_DIR = HERE / "mocks"
MAX_BODY = 256 * 1024


class RateLimiter:
    """Serialises upstream calls so they start at least MIN_INTERVAL apart."""

    def __init__(self, interval: float):
        self.interval = interval
        self.lock = threading.Lock()
        self.next_slot = 0.0
        self.waiting = 0

    def acquire(self, max_wait: float) -> bool:
        with self.lock:
            now = time.monotonic()
            slot = max(now, self.next_slot)
            if slot - now > max_wait:
                return False
            self.next_slot = slot + self.interval
            self.waiting += 1
        delay = slot - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        with self.lock:
            self.waiting -= 1
        return True


limiter = RateLimiter(MIN_INTERVAL)
_cache: dict[str, dict] = {}
_cache_lock = threading.Lock()
_stats = {"bedrock": 0, "cache": 0, "mock": 0, "errors": 0}
_bedrock_client = None
_bedrock_error = ""
_client_lock = threading.Lock()
AUTH_ERRORS = {"ExpiredTokenException", "UnrecognizedClientException", "InvalidSignatureException",
               "ExpiredToken", "AccessDeniedException", "NoCredentialsError"}


def bedrock_client():
    """Build the client once; the credential check result is cached until reset_client()."""
    global _bedrock_client, _bedrock_error
    with _client_lock:
        if _bedrock_client is not None or _bedrock_error:
            return _bedrock_client
        if FORCE_MOCK:
            _bedrock_error = "MOCK=1"
            return None
        try:
            import boto3  # type: ignore
            from botocore.config import Config  # type: ignore
        except ImportError:
            _bedrock_error = "boto3 not installed (pip install -r proxy/requirements.txt)"
            return None
        session = boto3.Session(region_name=REGION)
        if session.get_credentials() is None:
            _bedrock_error = "no AWS credentials in environment / proxy/.env"
            return None
        # No SDK retries: a retry would be a second request inside the same 1 s slot.
        cfg = Config(retries={"max_attempts": 1, "mode": "standard"}, connect_timeout=5, read_timeout=READ_TIMEOUT)
        _bedrock_client = session.client("bedrock-runtime", config=cfg)
        return _bedrock_client


def reset_client(reason: str) -> None:
    """Drop the client after an auth failure; restart the proxy after pasting new creds into proxy/.env."""
    global _bedrock_client, _bedrock_error
    with _client_lock:
        _bedrock_client = None
        _bedrock_error = reason


def cache_key(req: dict) -> str:
    material = json.dumps(
        {k: req.get(k) for k in ("system", "prompt", "messages", "max_tokens", "temperature", "model")},
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()[:32]


def cache_get(key: str) -> dict | None:
    with _cache_lock:
        if key in _cache:
            return _cache[key]
    path = CACHE_DIR / f"{key}.json"
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        with _cache_lock:
            _cache[key] = data
        return data
    return None


def cache_put(key: str, data: dict) -> None:
    with _cache_lock:
        _cache[key] = data
    try:
        CACHE_DIR.mkdir(exist_ok=True)
        (CACHE_DIR / f"{key}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def mock_response(req: dict, reason: str) -> dict:
    """Canned answer: request's own `mock` text > mocks/<mock_key>.json > generic."""
    text = req.get("mock")
    key = str(req.get("mock_key") or "")
    if not text and key and all(c.isalnum() or c in "-_." for c in key):
        path = MOCK_DIR / f"{key}.json"
        if path.exists():
            try:
                text = json.loads(path.read_text(encoding="utf-8")).get("text")
            except (OSError, json.JSONDecodeError):
                text = None
    if not text:
        generic = MOCK_DIR / "_default.json"
        text = json.loads(generic.read_text(encoding="utf-8"))["text"] if generic.exists() else "（模擬回應）"
    _stats["mock"] += 1
    return {"text": text, "source": "mock", "reason": reason, "model": None}


def call_bedrock(client, req: dict) -> dict:
    messages = req.get("messages")
    if not messages:
        messages = [{"role": "user", "content": [{"text": str(req.get("prompt", ""))}]}]
    else:
        messages = [
            {"role": m["role"], "content": [{"text": m["content"]}] if isinstance(m.get("content"), str) else m["content"]}
            for m in messages
        ]
    model = req.get("model") if req.get("model") in ALLOWED_MODELS else MODEL_ID
    kwargs = {
        "modelId": model,
        "messages": messages,
        "inferenceConfig": {
            "maxTokens": int(min(req.get("max_tokens", 800), 4000)),
            "temperature": float(req.get("temperature", 0.2)),
        },
    }
    if req.get("system"):
        kwargs["system"] = [{"text": str(req["system"])}]
    resp = client.converse(**kwargs)
    parts = resp.get("output", {}).get("message", {}).get("content", [])
    text = "".join(p.get("text", "") for p in parts)
    _stats["bedrock"] += 1
    return {"text": text, "source": "bedrock", "model": kwargs["modelId"], "usage": resp.get("usage")}


def handle_chat(req: dict) -> dict:
    started = time.monotonic()
    key = cache_key(req)
    if not req.get("no_cache"):
        hit = cache_get(key)
        if hit:
            _stats["cache"] += 1
            return {**hit, "source": "cache", "latency_ms": int((time.monotonic() - started) * 1000)}
    client = bedrock_client()
    if client is None:
        out = mock_response(req, _bedrock_error)
    elif not limiter.acquire(MAX_QUEUE_WAIT):
        out = mock_response(req, f"queue wait > {MAX_QUEUE_WAIT}s (1 req/s limit)")
    else:
        try:
            out = call_bedrock(client, req)
            if out["text"].strip():
                cache_put(key, out)
        except Exception as exc:  # noqa: BLE001 - any upstream failure falls back to mock
            _stats["errors"] += 1
            code = getattr(exc, "response", {}).get("Error", {}).get("Code", "") if hasattr(exc, "response") else ""
            kind = code or type(exc).__name__
            sys.stderr.write(f"[proxy] bedrock error {kind}: {str(exc)[:300]}\n")  # details stay in the server log
            if kind in AUTH_ERRORS:
                reset_client(f"AWS credentials rejected ({kind}); paste fresh creds into proxy/.env and restart")
            out = mock_response(req, f"bedrock error: {kind}")
    out["latency_ms"] = int((time.monotonic() - started) * 1000)
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "TeamLLMProxy/1.1"
    timeout = 30  # drop idle / slow-loris connections

    def _cors(self) -> None:
        origin = self.headers.get("Origin", "")
        if "*" in ALLOW_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", "*")
        elif origin in ALLOW_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Team-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _send(self, code: int, payload: dict | None) -> None:
        self.send_response(code)
        self._cors()
        if payload is None:
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send(204, None)

    def _authorised(self) -> bool:
        if not TEAM_TOKEN:
            return True
        given = self.headers.get("X-Team-Token", "").encode("utf-8")
        return hmac.compare_digest(given, TEAM_TOKEN.encode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        if self.path.rstrip("/") in ("", "/health"):
            client = bedrock_client()
            if not self._authorised():  # public view: liveness only
                self._send(200, {"ok": True, "mode": "bedrock" if client else "mock", "auth": True})
                return
            self._send(200, {
                "ok": True,
                "mode": "bedrock" if client else "mock",
                "why_mock": None if client else _bedrock_error,
                "model": MODEL_ID,
                "region": REGION,
                "rps": RPS,
                "queue": limiter.waiting,
                "stats": _stats,
                "auth": bool(TEAM_TOKEN),
            })
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path.rstrip("/") != "/v1/chat":
            self._send(404, {"error": "not found"})
            return
        if not self._authorised():
            self._send(401, {"error": "missing or wrong X-Team-Token"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length <= 0 or length > MAX_BODY:
            self._send(400, {"error": "empty or too large body"})
            return
        try:
            req = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(req, dict) or not (req.get("prompt") or req.get("messages")):
                raise ValueError("need prompt or messages")
            msgs = req.get("messages")
            if msgs is not None and not (isinstance(msgs, list) and all(
                    isinstance(m, dict) and m.get("role") in ("user", "assistant") and "content" in m for m in msgs)):
                raise ValueError("messages must be [{role: user|assistant, content}]")
            req["max_tokens"] = int(req.get("max_tokens") or 800)
            req["temperature"] = float(req.get("temperature") if req.get("temperature") is not None else 0.2)
        except (ValueError, TypeError, UnicodeDecodeError) as exc:
            self._send(400, {"error": f"bad request: {type(exc).__name__}"})
            return
        self._send(200, handle_chat(req))

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[proxy] %s - %s\n" % (self.address_string(), fmt % args))


def main() -> None:
    client = bedrock_client()
    mode = "bedrock" if client else f"mock ({_bedrock_error})"
    print(f"[proxy] http://{HOST}:{PORT}  mode={mode}  model={MODEL_ID}  rps={RPS}  auth={'on' if TEAM_TOKEN else 'off'}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
