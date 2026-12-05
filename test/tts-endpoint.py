"""验证 enlearn.py 的 /tts 高清朗读接口（真实合成 MP3 + 逐词时间轴）。"""
import base64
import json
import os
import sys
import threading
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import enlearn

httpd = enlearn.ThreadingHTTPServer(("127.0.0.1", 17321), enlearn.Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
try:
    url = (
        "http://127.0.0.1:17321/tts?text="
        + urllib.parse.quote("Alice was beginning to get very tired of sitting by her sister on the bank.")
        + "&voice=en-GB-SoniaNeural&format=json"
    )
    with urllib.request.urlopen(url, timeout=40) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        ctype = resp.headers.get("Content-Type")
    data = base64.b64decode(payload["audio"])
    words = payload["words"]
    print("content-type:", ctype, "mp3 bytes:", len(data), "words:", len(words))
    assert ctype == "application/json" and len(data) > 10000, "bad tts response"
    assert len(words) >= 10, "too few word boundaries"
    assert all("t" in w and "w" in w for w in words), "bad boundary shape"
    assert words[0]["w"].lower().startswith("alice"), words[0]
    print("first boundaries:", words[:3])
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "demo-sonia.mp3")
    with open(out, "wb") as f:
        f.write(data)
    print("saved", out)
finally:
    httpd.shutdown()
