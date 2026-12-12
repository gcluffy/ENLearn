# -*- coding: utf-8 -*-
"""ENLearn 启动器：本地服务 + 原生窗口（pywebview / WebView2），不可用时自动退回浏览器。

支持 PyInstaller 打包（sys.frozen）。使用固定端口保证 IndexedDB 数据源稳定，
WebView2 数据持久化在 %LOCALAPPDATA%/ENLearn。
"""
import base64
import json
import os
import re
import socket
import sys
import threading
import time
import webbrowser
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlsplit, parse_qs, quote

PORT = 17321

# 高清朗读（微软神经网络音色）白名单
TTS_VOICES = {
    "en-US-AriaNeural", "en-US-JennyNeural", "en-US-GuyNeural",
    "en-GB-SoniaNeural", "en-GB-RyanNeural",
}
TTS_MAX_CHARS = 2000

# 在线书库：GitHub 开源期刊源（服务端代理抓取，规避浏览器 CORS）
ONLINE_SOURCES = {
    "new_yorker": {
        "repo": "hehonghui/awesome-english-ebooks",
        "dir": "02_new_yorker",
        "label": "纽约客",
        "file_re": r"^02_new_yorker/(\d{4}\.\d{2}\.\d{2})/new_yorker\.\1\.epub$",
    },
}
ONLINE_LIST_TTL = 6 * 3600

# 句子 / 段落翻译：服务端请求规避浏览器 CORS，并优先使用国内可达的 Bing 翻译
TRANSLATE_MAX_CHARS = 2000
TRANSLATE_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
_TRANS_CACHE = {}
_TRANS_LOCK = threading.Lock()
_TRANS_CACHE_MAX = 600


def online_cache_dir():
    base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    d = os.path.join(base, "ENLearn", "online-cache")
    os.makedirs(d, exist_ok=True)
    return d


def gh_tree_items(repo, path):
    """抓取 GitHub 目录页并解析内嵌 JSON，返回 [{name, contentType}]。"""
    import urllib.request
    url = "https://github.com/%s/tree/master/%s" % (repo, path)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        html = resp.read().decode("utf-8", "replace")
    m = re.search(
        r'<script type="application/json" data-target="react-app.embeddedData">(.*?)</script>',
        html, re.S)
    if not m:
        raise ValueError("github page layout changed")
    data = json.loads(m.group(1))
    return data["payload"]["codeViewTreeRoute"]["tree"]["items"]


def gh_api_items(repo, path):
    """备用：GitHub contents API（可能限流）。"""
    import urllib.request
    url = "https://api.github.com/repos/%s/contents/%s" % (repo, path)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        arr = json.loads(resp.read().decode("utf-8"))
    return [{"name": x["name"],
             "contentType": "directory" if x.get("type") == "dir" else "file"}
            for x in arr]


def online_list(source, refresh=False):
    """期刊目录列表；磁盘缓存 6 小时，抓取失败时退回旧缓存。"""
    cfg = ONLINE_SOURCES[source]
    cache_file = os.path.join(online_cache_dir(), "list_%s.json" % source)
    cached = None
    try:
        with open(cache_file, encoding="utf-8") as f:
            cached = json.load(f)
    except Exception:
        pass
    if cached and not refresh and time.time() - cached.get("fetchedAt", 0) < ONLINE_LIST_TTL:
        return cached
    try:
        try:
            items = gh_tree_items(cfg["repo"], cfg["dir"])
        except Exception:
            items = gh_api_items(cfg["repo"], cfg["dir"])
        dates = sorted(
            (x["name"] for x in items
             if x.get("contentType") == "directory"
             and re.match(r"^\d{4}\.\d{2}\.\d{2}$", x["name"])),
            reverse=True)
        if not dates:
            raise ValueError("no issues found")
        payload = {
            "source": source,
            "label": cfg["label"],
            "issues": [{"issue": d,
                        "path": "%s/%s/new_yorker.%s.epub" % (cfg["dir"], d, d)}
                       for d in dates],
            "fetchedAt": time.time(),
        }
        try:
            with open(cache_file, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
        except OSError:
            pass
        return payload
    except Exception:
        if cached:
            return cached
        raise


def gh_download(repo, path, dest):
    """下载期刊 EPUB：raw 直连优先，失败依次尝试加速镜像；先写临时文件再落盘。"""
    import urllib.request
    raw = "https://raw.githubusercontent.com/%s/master/%s" % (repo, path)
    urls = [raw,
            "https://ghfast.top/" + raw,
            "https://gh-proxy.com/" + raw,
            "https://ghproxy.net/" + raw]
    last = None
    for u in urls:
        tmp = dest + ".part-%d" % threading.get_ident()
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as resp, open(tmp, "wb") as f:
                expected = resp.headers.get("Content-Length")
                total = 0
                while True:
                    chunk = resp.read(262144)
                    if not chunk:
                        break
                    f.write(chunk)
                    total += len(chunk)
            # 完整性校验：分块读取时连接被提前断开不会抛错，必须核对长度与 ZIP 结尾
            if expected and total != int(expected):
                raise ValueError("incomplete download %d/%s" % (total, expected))
            if total < 10000:
                raise ValueError("file too small")
            with open(tmp, "rb") as f:
                if f.read(2) != b"PK":
                    raise ValueError("not a zip file")
                f.seek(max(0, total - 65558), os.SEEK_SET)
                if b"PK\x05\x06" not in f.read():
                    raise ValueError("zip end-of-central-directory missing")
            os.replace(tmp, dest)
            return
        except Exception as e:
            last = e
            try:
                os.remove(tmp)
            except OSError:
                pass
    raise last or RuntimeError("download failed")


def tts_synthesize(text, voice, rate):
    """调用 edge-tts 合成整段语音，返回 (MP3 字节, 逐词时间轴)。需联网。

    时间轴来自 WordBoundary 事件：t/d 单位为秒，w 为该词文本，
    供前端在播放时逐词跟随高亮。"""
    import asyncio
    import edge_tts

    async def run():
        communicate = edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary")
        buf = bytearray()
        words = []
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                buf.extend(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                words.append({
                    "w": chunk["text"],
                    "t": round(chunk["offset"] / 10000000.0, 3),
                    "d": round(chunk["duration"] / 10000000.0, 3),
                })
        return bytes(buf), words

    return asyncio.run(run())


_BING_STATE = {"host": "", "ig": "", "iid": "", "key": "", "token": "", "exp": 0}
_BING_LOCK = threading.Lock()


def _bing_session(force=False):
    """获取 Bing 翻译页的 IG 与防滥用参数；网页端免费接口，无需 API Key。"""
    import urllib.request
    now = time.time()
    with _BING_LOCK:
        if not force and _BING_STATE["ig"] and _BING_STATE["exp"] > now:
            return dict(_BING_STATE)
    for host in ("https://cn.bing.com", "https://www.bing.com"):
        try:
            req = urllib.request.Request(host + "/translator", headers={
                "User-Agent": TRANSLATE_UA,
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            })
            with urllib.request.urlopen(req, timeout=10) as resp:
                html = resp.read().decode("utf-8", "replace")
            ig = re.search(r'IG:"([0-9A-Fa-f]+)"', html)
            iid = re.search(r'data-iid="([^"]+)"', html)
            abuse = re.search(
                r'params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)",(\d+)\]', html)
            if not ig or not abuse:
                continue
            sess = {
                "host": host,
                "ig": ig.group(1),
                "iid": (iid.group(1) if iid else "translator.5023") + ".1",
                "key": abuse.group(1),
                "token": abuse.group(2),
                "exp": now + 600,
            }
            with _BING_LOCK:
                _BING_STATE.update(sess)
            return sess
        except Exception:
            continue
    return None


def bing_translate(text, to="zh-Hans"):
    import urllib.request
    for attempt in (0, 1):
        sess = _bing_session(force=attempt > 0)
        if not sess:
            break
        url = "%s/ttranslatev3?isVertical=1&&IG=%s&IID=%s" % (sess["host"], sess["ig"], sess["iid"])
        body = urllib.parse.urlencode({
            "fromLang": "auto-detect", "text": text, "to": to,
            "token": sess["token"], "key": sess["key"],
        }).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers={
            "User-Agent": TRANSLATE_UA,
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": sess["host"] + "/translator",
        })
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                raw = resp.read().decode("utf-8", "replace")
        except Exception:
            continue
        if not raw.strip():
            continue
        try:
            data = json.loads(raw)
        except ValueError:
            continue
        if isinstance(data, list) and data:
            items = data[0].get("translations") or []
            if items and items[0].get("text"):
                return items[0]["text"].strip()
        # statusCode 204/205 表示参数失效：刷新 token 后重试一次
    raise RuntimeError("bing translate failed")


def mymemory_translate(text, to="zh-CN"):
    import urllib.request
    url = "https://api.mymemory.translated.net/get?q=%s&langpair=en|%s" % (
        quote(text[:480]), quote(to))
    req = urllib.request.Request(url, headers={"User-Agent": TRANSLATE_UA})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8", "replace"))
    out = ((data or {}).get("responseData") or {}).get("translatedText") or ""
    out = out.strip()
    if not out or re.search(r"MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID", out, re.I):
        raise RuntimeError("mymemory empty")
    return out


def google_translate(text, to="zh-CN"):
    import urllib.request
    url = ("https://translate.googleapis.com/translate_a/single"
           "?client=gtx&sl=en&tl=%s&dt=t&q=%s" % (quote(to), quote(text)))
    req = urllib.request.Request(url, headers={"User-Agent": TRANSLATE_UA})
    with urllib.request.urlopen(req, timeout=6) as resp:
        data = json.loads(resp.read().decode("utf-8", "replace"))
    out = "".join(seg[0] for seg in (data[0] or []) if seg and seg[0])
    if not out.strip():
        raise RuntimeError("google empty")
    return out.strip()


def translate_text(text):
    """按 Bing → MyMemory → Google 顺序尝试，返回 (译文, 服务名)。"""
    key = text.strip()
    now = time.time()
    with _TRANS_LOCK:
        hit = _TRANS_CACHE.get(key)
    if hit and now - hit[0] < 7 * 86400:
        return hit[1], hit[2]
    last = None
    for name, fn in (("bing", bing_translate), ("mymemory", mymemory_translate), ("google", google_translate)):
        try:
            out = fn(key)
            if out:
                with _TRANS_LOCK:
                    _TRANS_CACHE[key] = (now, out, name)
                    while len(_TRANS_CACHE) > _TRANS_CACHE_MAX:
                        _TRANS_CACHE.pop(next(iter(_TRANS_CACHE)))
                return out, name
        except Exception as e:
            last = e
    raise last or RuntimeError("all translate providers failed")


def fetch_examples(word):
    """从有道词典抓取双语例句（最多 3 条）。需联网；服务端请求规避浏览器 CORS。"""
    import urllib.request
    url = "https://dict.youdao.com/jsonapi?q=" + quote(word)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    pairs = (data.get("blng_sents_part") or {}).get("sentence-pair") or []
    out = []
    for p in pairs[:3]:
        en = (p.get("sentence") or "").strip()
        zh = (p.get("sentence-translation") or "").strip()
        if en:
            out.append({"en": en, "zh": zh})
    return out


def app_dir():
    if getattr(sys, "frozen", False):
        return sys._MEIPASS
    return os.path.dirname(os.path.abspath(__file__))


APP_DIR = app_dir()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_DIR, **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        parsed = urlsplit(self.path)
        if parsed.path == "/tts":
            self.handle_tts(parsed.query)
            return
        if parsed.path == "/examples":
            self.handle_examples(parsed.query)
            return
        if parsed.path == "/online/list":
            self.handle_online_list(parsed.query)
            return
        if parsed.path == "/online/download":
            self.handle_online_download(parsed.query)
            return
        if parsed.path == "/translate":
            self.handle_translate(parsed.query)
            return
        super().do_GET()

    def do_POST(self):
        parsed = urlsplit(self.path)
        if parsed.path == "/translate":
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > 64 * 1024:
                self.send_error(400, "bad body")
                return
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                self.send_error(400, "bad json")
                return
            text = str((body or {}).get("text") or "").strip()
            self.respond_translate(text)
            return
        self.send_error(405, "method not allowed")

    def handle_translate(self, query):
        params = parse_qs(query)
        text = (params.get("text") or [""])[0].strip()
        self.respond_translate(text)

    def respond_translate(self, text):
        if not text:
            self.send_error(400, "missing text")
            return
        if len(text) > TRANSLATE_MAX_CHARS:
            text = text[:TRANSLATE_MAX_CHARS]
        try:
            out, provider = translate_text(text)
        except Exception:
            payload = json.dumps({"ok": False, "error": "translate unavailable"}, ensure_ascii=False).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        payload = json.dumps({"ok": True, "text": out, "provider": provider}, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def handle_tts(self, query):
        params = parse_qs(query)
        text = (params.get("text") or [""])[0].strip()
        voice = (params.get("voice") or ["en-US-AriaNeural"])[0]
        if voice not in TTS_VOICES:
            voice = "en-US-AriaNeural"
        try:
            rate = float((params.get("rate") or ["1"])[0])
        except ValueError:
            rate = 1.0
        rate = max(0.5, min(2.0, rate))
        if not text:
            self.send_error(400, "missing text")
            return
        if len(text) > TTS_MAX_CHARS:
            text = text[:TTS_MAX_CHARS]
        want_json = (params.get("format") or [""])[0] == "json"
        try:
            audio, words = tts_synthesize(text, voice, "%+d%%" % int(round((rate - 1) * 100)))
        except ImportError:
            self.send_error(503, "edge-tts unavailable")
            return
        except Exception:
            self.send_error(502, "tts synthesis failed")
            return
        if not audio:
            self.send_error(502, "empty audio")
            return
        if want_json:
            payload = json.dumps({
                "audio": base64.b64encode(audio).decode("ascii"),
                "words": words,
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        self.send_response(200)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Content-Length", str(len(audio)))
        self.end_headers()
        self.wfile.write(audio)

    def handle_examples(self, query):
        params = parse_qs(query)
        word = (params.get("word") or [""])[0].strip().lower()
        if not word or len(word) > 64:
            self.send_error(400, "missing word")
            return
        try:
            examples = fetch_examples(word)
        except Exception:
            self.send_error(502, "examples fetch failed")
            return
        payload = json.dumps({"examples": examples}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def handle_online_list(self, query):
        params = parse_qs(query)
        source = (params.get("source") or ["new_yorker"])[0]
        if source not in ONLINE_SOURCES:
            self.send_error(400, "unknown source")
            return
        refresh = (params.get("refresh") or [""])[0] == "1"
        try:
            data = online_list(source, refresh)
        except Exception:
            self.send_error(502, "online list fetch failed")
            return
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def handle_online_download(self, query):
        params = parse_qs(query)
        path = (params.get("path") or [""])[0]
        matched = None
        for src, cfg in ONLINE_SOURCES.items():
            m = re.match(cfg["file_re"], path)
            if m:
                matched = (src, cfg, m.group(1))
                break
        if not matched:
            self.send_error(400, "invalid path")
            return
        src, cfg, issue = matched
        dest_dir = os.path.join(online_cache_dir(), src)
        os.makedirs(dest_dir, exist_ok=True)
        dest = os.path.join(dest_dir, issue + ".epub")
        try:
            if not (os.path.exists(dest) and os.path.getsize(dest) > 10000):
                gh_download(cfg["repo"], path, dest)
            with open(dest, "rb") as f:
                data = f.read()
        except Exception:
            self.send_error(502, "download failed")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/epub+zip")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def storage_dir():
    base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    d = os.path.join(base, "ENLearn", "webview")
    os.makedirs(d, exist_ok=True)
    return d


def port_available(port):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def main():
    url = "http://127.0.0.1:%d/index.html" % PORT
    httpd = None
    if port_available(PORT):
        httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        print("ENLearn running at %s" % url)
    else:
        print("Port %d busy; assuming another ENLearn instance is serving." % PORT)

    try:
        import webview  # pywebview
        webview.create_window(
            "ENLearn · 英语学习", url,
            width=1360, height=900, min_size=(960, 640),
        )
        webview.start(private_mode=False, storage_path=storage_dir())
    except Exception as exc:
        print("Native window unavailable (%s); opening browser instead." % exc)
        webbrowser.open(url)
        if httpd is None:
            return
        print("Press Ctrl+C to quit.")
        try:
            while True:
                threading.Event().wait(3600)
        except KeyboardInterrupt:
            pass
    if httpd is not None:
        httpd.shutdown()


if __name__ == "__main__":
    main()
