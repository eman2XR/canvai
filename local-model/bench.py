"""Times the img2img-turbo sketch model on this Mac: load time, first run, and warm runs at a few sizes and precisions.
Writes the generated images to out/ so the quality can be checked by eye."""

import os
import sys
import time

os.environ.setdefault("HF_HUB_OFFLINE", "1")
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "img2img-turbo")
os.chdir(REPO)
sys.path.insert(0, REPO)
sys.path.insert(0, os.path.join(REPO, "src"))

import torch
from PIL import Image, ImageDraw
import torchvision.transforms.functional as F

from src.pix2pix_turbo import Pix2Pix_Turbo
from src.model import DEVICE

OUT = os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)


def stick_figure(size):
    """A rough stick figure, white lines on black, as the model expects."""
    img = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(img)
    s = size / 512
    w = max(2, int(5 * s))
    d.ellipse([226 * s, 90 * s, 286 * s, 150 * s], outline=255, width=w)
    d.line([256 * s, 150 * s, 256 * s, 300 * s], fill=255, width=w)
    d.line([256 * s, 190 * s, 196 * s, 250 * s], fill=255, width=w)
    d.line([256 * s, 190 * s, 316 * s, 250 * s], fill=255, width=w)
    d.line([256 * s, 300 * s, 340 * s, 300 * s, 340 * s, 400 * s], fill=255, width=w, joint="curve")
    d.line([256 * s, 300 * s, 320 * s, 310 * s, 320 * s, 405 * s], fill=255, width=w, joint="curve")
    d.line([200 * s, 300 * s, 380 * s, 300 * s], fill=255, width=w)
    d.line([210 * s, 300 * s, 210 * s, 420 * s], fill=255, width=w)
    d.line([370 * s, 300 * s, 370 * s, 420 * s], fill=255, width=w)
    return img.convert("RGB")


def sync():
    if DEVICE == "mps":
        torch.mps.synchronize()
    elif DEVICE == "cuda":
        torch.cuda.synchronize()


def run(model, size, prompt, r=0.4, seed=42, autocast=False):
    c_t = (F.to_tensor(stick_figure(size)) > 0.5).unsqueeze(0).to(DEVICE).float()
    torch.manual_seed(seed)
    noise = torch.randn((1, 4, size // 8, size // 8), device=DEVICE)
    sync()
    t = time.perf_counter()
    with torch.no_grad():
        if autocast:
            with torch.autocast(device_type=DEVICE, dtype=torch.float16):
                out = model(c_t, prompt, deterministic=False, r=r, noise_map=noise)
        else:
            out = model(c_t, prompt, deterministic=False, r=r, noise_map=noise)
    sync()
    dt = time.perf_counter() - t
    return dt, F.to_pil_image((out[0].float().cpu() * 0.5 + 0.5).clamp(0, 1))


def main():
    print(f"device: {DEVICE}, torch {torch.__version__}")
    t = time.perf_counter()
    model = Pix2Pix_Turbo("sketch_to_image_stochastic")
    model.set_eval()
    print(f"load: {time.perf_counter() - t:.1f}s")

    prompt = "a person sitting on a chair, clean illustration"
    stick_figure(512).save(os.path.join(OUT, "sketch.png"))

    for size, autocast in [(512, False), (512, True), (384, True), (256, True)]:
        label = f"{size}px {'fp16 autocast' if autocast else 'fp32'}"
        try:
            first, img = run(model, size, prompt, autocast=autocast)
            warm = [run(model, size, prompt, seed=42 + i, autocast=autocast)[0] for i in range(3)]
            img.save(os.path.join(OUT, f"result_{size}_{'fp16' if autocast else 'fp32'}.png"))
            print(f"{label}: first {first:.2f}s, warm {min(warm):.2f}-{max(warm):.2f}s")
        except Exception as e:
            print(f"{label}: failed: {type(e).__name__}: {str(e)[:300]}")


if __name__ == "__main__":
    main()
