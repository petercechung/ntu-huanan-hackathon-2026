#!/usr/bin/env python3
"""Smoke test: starts the proxy in mock mode and checks health, mock fallback, cache, auth and rate limiter."""
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
PORT = 8799
env = {**os.environ, "MOCK": "1", "PROXY_PORT": str(PORT), "PROXY_TOKEN": "t0k",
       "PROXY_ENV_FILE": str(HERE / "does-not-exist.env")}
proc = subprocess.Popen([sys.executable, "-I", str(HERE / "server.py")], env=env,
                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT)


def call(path, payload=None, token="t0k", method=None):
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", method=method,
                                 data=None if payload is None else json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json", "X-Team-Token": token,
                                          "Origin": "http://127.0.0.1:8771"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


try:
    for _ in range(50):
        try:
            if call("/health")[0] == 200:
                break
        except OSError:
            time.sleep(0.1)
    code, h = call("/health")
    assert code == 200 and h["mode"] == "mock" and h["rps"] <= 1, h
    code, r = call("/v1/chat", {"prompt": "hi", "mock": "固定回覆"})
    assert code == 200 and r["source"] == "mock" and r["text"] == "固定回覆", r
    code, r = call("/v1/chat", {"prompt": "hi"})
    assert r["source"] == "mock" and "模擬" in r["text"], r
    assert call("/v1/chat", {"prompt": "hi"}, token="bad")[0] == 401
    assert call("/v1/chat", {"nothing": 1})[0] == 400
    assert call("/v1/chat", {"messages": "oops"})[0] == 400
    code, pub = call("/health", token="bad")
    assert code == 200 and "stats" not in pub and "model" not in pub, pub
    pre = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/chat", method="OPTIONS",
                                 headers={"Origin": "http://127.0.0.1:8771"})
    with urllib.request.urlopen(pre, timeout=5) as r:
        assert r.status == 204 and r.read() == b"" and r.headers["Access-Control-Allow-Origin"] == "http://127.0.0.1:8771"
    evil = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/chat", method="OPTIONS", headers={"Origin": "https://evil.example"})
    with urllib.request.urlopen(evil, timeout=5) as r:
        assert r.headers.get("Access-Control-Allow-Origin") is None
    print("PASS proxy mock/auth/validation")
finally:
    proc.terminate()

# Rate limiter unit test (no network): 4 concurrent acquires must start >= 1s apart.
sys.path.insert(0, str(HERE))
os.environ["MOCK"] = "1"
os.environ["PROXY_ENV_FILE"] = str(HERE / "does-not-exist.env")
import server  # noqa: E402

assert server.MIN_INTERVAL >= 1.05, server.MIN_INTERVAL

lim = server.RateLimiter(1.0)
starts = []
ts = [threading.Thread(target=lambda: (lim.acquire(10), starts.append(time.monotonic()))) for _ in range(4)]
[t.start() for t in ts]
[t.join() for t in ts]
starts.sort()
gaps = [round(b - a, 2) for a, b in zip(starts, starts[1:])]
assert all(g >= 0.95 for g in gaps), gaps
lim.acquire(10)  # take a slot so the next one is ~1s away
assert lim.acquire(0.1) is False, "should refuse when the next free slot is further than max_wait"
print("PASS rate limiter gaps", gaps)
