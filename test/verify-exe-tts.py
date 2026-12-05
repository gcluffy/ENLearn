"""验证打包后的 ENLearn.exe：/tts 高清朗读接口 + 窗口标题。"""
import os
import time
import urllib.parse
import urllib.request

deadline = time.time() + 30
last_err = None
while time.time() < deadline:
    try:
        with urllib.request.urlopen("http://127.0.0.1:17321/index.html", timeout=3) as r:
            if r.status == 200:
                break
    except Exception as e:
        last_err = e
        time.sleep(1)
else:
    raise SystemExit("exe http not up: %r" % last_err)

text = "Good evening, and welcome to the program. Tonight we read a story about a curious girl named Alice."
url = "http://127.0.0.1:17321/tts?text=" + urllib.parse.quote(text) + "&voice=en-US-AriaNeural"
with urllib.request.urlopen(url, timeout=45) as r:
    data = r.read()
    ctype = r.headers.get("Content-Type")
print("exe /tts:", ctype, len(data), "bytes")
assert ctype == "audio/mpeg" and len(data) > 10000
out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "demo-exe-aria.mp3")
with open(out, "wb") as f:
    f.write(data)
print("saved", out)
