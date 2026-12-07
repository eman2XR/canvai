# Canvai

Draw on a canvas; every stroke is kept as a vector path and shown live as SVG. Press **Make it nice** (with an optional style) and Gemini redraws the rough sketch as a clean SVG in the same layout, shown in the AI version tab; copy or download either version. Talk to Gemini Live at the same time: it hears you, sees the canvas, and can run the redraw when you ask it to.

Site: https://eman2xr.github.io/canvai/

The Gemini key is kept in each browser's localStorage, never in this repository. On a device that already has a key saved by another site on `eman2xr.github.io` (Intuition Lab, vietwars), it is reused. Otherwise enter it when asked, or open the site once with `#gemini=KEY`.

Run locally: `python3 -m http.server -d web 8000`, then open http://localhost:8000.

## Live mode (local model)

Live mode redraws the sketch after every stroke with a sketch-to-image model running on this Mac
([img2img-turbo](https://github.com/GaParmar/img2img-turbo), SD-Turbo with the sketch LoRA, about 1 s per update at
512 px on an M2 Pro).

One-time setup, in `local-model/`: a Python 3.11 venv with the packages in `bench.py`/`server.py`, the repository cloned
to `local-model/img2img-turbo` (apply `local-model/img2img-turbo-mps.patch` there to run on the Mac GPU), and the weights from
`./download_weights.sh`.

Run `local-model/start_server.sh` in a Terminal (it serves http://127.0.0.1:8766), open the page, and press **Live**.
`local-model/.venv/bin/python local-model/bench.py` times the model and writes sample images to `local-model/out/`.
