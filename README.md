# Canvai

Draw on a canvas; every stroke is kept as a vector path and shown live as SVG. Press **Make it nice** (with an optional style) and Gemini redraws the rough sketch as a clean SVG in the same layout, shown in the AI version tab; copy or download either version. Talk to Gemini Live at the same time: it hears you, sees the canvas, and can run the redraw when you ask it to.

Site: https://eman2xr.github.io/canvai/

The Gemini key is kept in each browser's localStorage, never in this repository. On a device that already has a key saved by another site on `eman2xr.github.io` (Intuition Lab, vietwars), it is reused. Otherwise enter it when asked, or open the site once with `#gemini=KEY`.

Run locally: `python3 -m http.server -d web 8000`, then open http://localhost:8000.
