"""Local sketch-to-image server for Canvai, using the img2img-turbo sketch model on this Mac's GPU.

GET  /           -> the Canvai page from web/ (so a phone on the same Wi-Fi needs only this server)
GET  /health    -> {"ready": bool, "device": str, "error": str|null}
POST /generate  {"image": <base64 PNG, white lines on black>, "prompt": str, "r": float, "seed": int}
                -> {"image": <base64 JPEG>, "ms": int}

Run: local-model/.venv/bin/python local-model/server.py [--port 8766] [--wifi] [--fp32]
"""

import argparse
import base64
import io
import json
import mimetypes
import os
import ssl
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("HF_HUB_OFFLINE", "1")
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "img2img-turbo")
WEB = os.path.realpath(os.path.join(HERE, "..", "web"))
CERTS = os.path.join(HERE, "certs")
SITE = "https://eman2xr.github.io/canvai/"
# Filled in at start: the HTTPS address of this server for the published site, used by the setup page.
links = {"phone": "", "https": ""}
sys.path.insert(0, REPO)
sys.path.insert(0, os.path.join(REPO, "src"))

import torch
import torchvision.transforms.functional as F
from PIL import Image

# Origins allowed to call the server: the local dev page and the published site.
ALLOWED_ORIGINS = {
    "http://localhost:8765",
    "http://127.0.0.1:8765",
    "https://eman2xr.github.io",
}

state = {"model": None, "ready": False, "error": None, "device": None, "fp16": True}
lock = threading.Lock()


def load_model():
    try:
        cwd = os.getcwd()
        os.chdir(REPO)
        from src.pix2pix_turbo import Pix2Pix_Turbo
        from src.model import DEVICE

        t = time.perf_counter()
        model = Pix2Pix_Turbo("sketch_to_image_stochastic")
        model.set_eval()
        os.chdir(cwd)
        state.update(model=model, device=DEVICE)
        # One small run so the first real request does not pay for kernel compilation.
        generate(Image.new("RGB", (256, 256)), "warm up", 0.4, 0)
        state["ready"] = True
        print(f"Model ready on {DEVICE} in {time.perf_counter() - t:.1f}s", flush=True)
    except Exception as e:
        state["error"] = f"{type(e).__name__}: {e}"
        print(f"Model failed to load: {state['error']}", flush=True)


def generate(sketch, prompt, r, seed):
    """Runs the model on a white-on-black sketch; sizes are rounded down to multiples of 8."""
    model = state["model"]
    device = state["device"]
    w, h = sketch.size
    w8, h8 = max(64, w - w % 8), max(64, h - h % 8)
    if (w8, h8) != (w, h):
        sketch = sketch.resize((w8, h8))
    c_t = (F.to_tensor(sketch.convert("RGB")) > 0.5).unsqueeze(0).to(device).float()
    gen = torch.Generator(device="cpu").manual_seed(int(seed))
    noise = torch.randn((1, 4, h8 // 8, w8 // 8), generator=gen).to(device)
    with lock, torch.no_grad():
        if state["fp16"] and device in ("mps", "cuda"):
            with torch.autocast(device_type=device, dtype=torch.float16):
                out = model(c_t, prompt, deterministic=False, r=float(r), noise_map=noise)
        else:
            out = model(c_t, prompt, deterministic=False, r=float(r), noise_map=noise)
    return F.to_pil_image((out[0].float().cpu() * 0.5 + 0.5).clamp(0, 1))


class Handler(BaseHTTPRequestHandler):
    def cors(self):
        origin = self.headers.get("Origin", "")
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            # Lets an https page reach this local server in browsers that ask first (Private Network Access).
            self.send_header("Access-Control-Allow-Private-Network", "true")

    def reply(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path == "/health":
            return self.reply(200, {"ready": state["ready"], "device": state["device"], "error": state["error"]})
        if path == "/canvai-ca.crt":
            return self.send_bytes(open(os.path.join(CERTS, "ca.crt"), "rb").read(), "application/x-x509-ca-cert")
        if path == "/setup":
            return self.send_bytes(setup_page().encode(), "text/html; charset=utf-8")
        self.serve_file(path)

    def send_bytes(self, data, ctype):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def serve_file(self, path):
        """Serves the page's files from web/, never anything outside it, and never cached so edits show at once."""
        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        full = os.path.realpath(os.path.join(WEB, rel))
        if not full.startswith(WEB + os.sep) or not os.path.isfile(full):
            return self.reply(404, {"error": "not found"})
        with open(full, "rb") as f:
            data = f.read()
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if full.endswith(".js"):
            ctype = "text/javascript"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path != "/generate":
            return self.reply(404, {"error": "not found"})
        if not state["ready"]:
            return self.reply(503, {"error": state["error"] or "Model is still loading."})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length > 8_000_000:
                return self.reply(413, {"error": "Sketch is too large."})
            req = json.loads(self.rfile.read(length))
            sketch = Image.open(io.BytesIO(base64.b64decode(req["image"])))
            t = time.perf_counter()
            img = generate(sketch, str(req.get("prompt", ""))[:500], float(req.get("r", 0.4)), int(req.get("seed", 42)))
            ms = int((time.perf_counter() - t) * 1000)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=90)
            self.reply(200, {"image": base64.b64encode(buf.getvalue()).decode(), "ms": ms})
        except Exception as e:
            self.reply(500, {"error": f"{type(e).__name__}: {e}"})

    def log_message(self, fmt, *args):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8766)
    ap.add_argument("--wifi", action="store_true", help="Also accept devices on the local network, such as a phone.")
    ap.add_argument("--fp32", action="store_true", help="Run in full precision instead of float16 autocast.")
    args = ap.parse_args()
    state["fp16"] = not args.fp32
    threading.Thread(target=load_model, daemon=True).start()
    host = "0.0.0.0" if args.wifi else "127.0.0.1"
    httpd = ThreadingHTTPServer((host, args.port), Handler)
    print(f"Canvai on this Mac: http://localhost:{args.port}/", flush=True)

    if args.wifi:
        name, ip = lan_names()
        # HTTPS on the next port, so the published (https) site on a phone can reach this server.
        https_port = args.port + 1
        try:
            ensure_certs(name or "localhost", ip or "127.0.0.1")
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(os.path.join(CERTS, "server.pem"), os.path.join(CERTS, "server.key"))
            httpsd = ThreadingHTTPServer((host, https_port), Handler)
            httpsd.socket = ctx.wrap_socket(httpsd.socket, server_side=True)
            threading.Thread(target=httpsd.serve_forever, daemon=True).start()
            target = name or ip
            links["https"] = f"https://{target}:{https_port}"
            links["phone"] = f"{SITE}#mac={links['https']}"
        except Exception as e:
            print(f"HTTPS is off ({type(e).__name__}: {e}); the published site cannot reach this Mac from a phone.", flush=True)
        plain = f"http://{name or ip}:{args.port}"
        print("", flush=True)
        print(f"Phone, this page directly (Live works, no voice):  {plain}/", flush=True)
        if links["phone"]:
            print(f"Phone, first time only, install the certificate:  {plain}/setup", flush=True)
            print(f"Phone, the published site with Live and voice:    {links['phone']}", flush=True)
            print_qr(f"{plain}/setup", "Scan with the iPhone camera to open the setup page:")
        if ip and not name:
            print("Note: this Mac has no Bonjour name; if its Wi-Fi address changes, restart this server.", flush=True)
    print("Loading model...", flush=True)
    httpd.serve_forever()


def lan_names():
    """The Mac's Bonjour name and its Wi-Fi address (not a VPN address)."""
    name = ""
    ip = ""
    try:
        n = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True, text=True).stdout.strip()
        name = f"{n}.local" if n else ""
    except OSError:
        pass
    for iface in ("en0", "en1"):
        try:
            ip = subprocess.run(["ipconfig", "getifaddr", iface], capture_output=True, text=True).stdout.strip()
        except OSError:
            ip = ""
        if ip:
            break
    return name, ip


def ensure_certs(name, ip):
    """Creates the local certificates on first use, and again when the Mac's name or Wi-Fi address changes."""
    names_file = os.path.join(CERTS, "server.names")
    current = open(names_file).read().strip() if os.path.exists(names_file) else ""
    if current != f"{name} {ip}" or not os.path.exists(os.path.join(CERTS, "server.pem")):
        subprocess.run([os.path.join(HERE, "make_certs.sh"), name, ip], check=True)


def print_qr(url, title):
    try:
        import qrcode
    except ImportError:
        return
    qr = qrcode.QRCode(border=1)
    qr.add_data(url)
    print(f"\n{title}", flush=True)
    qr.print_ascii(invert=True)


def setup_page():
    """One-time phone setup: install and trust the local certificate, then open the published site."""
    return f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Canvai phone setup</title><style>body{{font:16px -apple-system,sans-serif;max-width:560px;margin:24px auto;padding:0 16px;line-height:1.45}}
a.btn{{display:block;text-align:center;padding:14px;border-radius:12px;background:#0071e3;color:#fff;text-decoration:none;font-weight:600;margin:12px 0}}
li{{margin:8px 0}} small{{color:#6e6e73}}</style></head><body>
<h1>Canvai on this phone</h1>
<p>This lets the published Canvai site on your phone use the drawing model on your Mac. You only do it once.</p>
<ol>
<li><a class="btn" href="/canvai-ca.crt">1. Download the certificate</a>Tap <b>Allow</b> when Safari asks.</li>
<li>Open <b>Settings &gt; General &gt; VPN &amp; Device Management</b>, tap <b>Canvai Local Network CA</b>, then <b>Install</b>.</li>
<li>Open <b>Settings &gt; General &gt; About &gt; Certificate Trust Settings</b> and turn on <b>Canvai Local Network CA</b>.</li>
<li><a class="btn" href="{links['phone']}">4. Open Canvai</a>Add it to your Home Screen if you like. Live works whenever your Mac runs <code>start_server.sh --wifi</code>.</li>
</ol>
<p><small>The certificate only works for addresses on your local network (.local names and private IPs), so it cannot be used to
impersonate real websites. Remove it any time in VPN &amp; Device Management.</small></p>
</body></html>"""


if __name__ == "__main__":
    main()
