// Canvai: a drawing canvas whose strokes are kept as vector paths and shown live as SVG, with a Gemini Live voice
// conversation that sees the drawing. The Gemini key stays in this browser's localStorage, never in the repository.

const $ = (s) => document.querySelector(s);
const canvas = $('#canvas');
const ctx = canvas.getContext('2d');
const preview = $('#preview');
const code = $('#code');

// ---------- Drawing model ----------

const strokes = [];
const redoStack = [];
let tool = 'pen';
let current = null;
let erasedThisGesture = null;
let size = { w: 0, h: 0 };

function resize() {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  size = { w: Math.round(r.width), h: Math.round(r.height) };
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  redraw();
}
new ResizeObserver(resize).observe(canvas);

// Removes points closer than a small distance to the previous kept point, so paths stay compact.
function thin(points, minDist) {
  if (points.length < 3) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const q = out[out.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= minDist) out.push(p);
  }
  out.push(points[points.length - 1]);
  return out;
}

const r1 = (n) => Math.round(n * 10) / 10;

// Builds a smooth SVG path through the points using quadratic curves between midpoints.
function pathData(points) {
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M${r1(x)} ${r1(y)}l0.01 0`;
  }
  let d = `M${r1(points[0][0])} ${r1(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${r1(x)} ${r1(y)} ${r1((x + nx) / 2)} ${r1((y + ny) / 2)}`;
  }
  const last = points[points.length - 1];
  d += `L${r1(last[0])} ${r1(last[1])}`;
  return d;
}

function strokePath2D(s) {
  return new Path2D(pathData(s.points));
}

function drawStroke(c, s) {
  c.strokeStyle = s.color;
  c.lineWidth = s.width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke(s.path || strokePath2D(s));
}

function redraw() {
  ctx.clearRect(0, 0, size.w, size.h);
  for (const s of strokes) drawStroke(ctx, s);
  if (current) drawStroke(ctx, current);
}

function toSVG() {
  const w = size.w || 800;
  const h = size.h || 600;
  const body = strokes
    .map((s) => `  <path d="${pathData(s.points)}" stroke="${s.color}" stroke-width="${s.width}"/>`)
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none" stroke-linecap="round" stroke-linejoin="round">\n${body}\n</svg>`;
}

// The right pane shows either the raw strokes ('sketch') or the latest AI redraw ('ai').
let view = 'sketch';
let aiSVG = '';
const currentSVG = () => (view === 'ai' && aiSVG ? aiSVG : toSVG());

function showView() {
  const svg = currentSVG();
  preview.innerHTML = svg;
  code.textContent = svg;
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.view === view);
    if (t.dataset.view === 'ai') t.disabled = !aiSVG;
  });
}

function updateSVG() {
  if (view === 'sketch') showView();
  scheduleSnapshot();
}

function pointFrom(ev) {
  const r = canvas.getBoundingClientRect();
  return [ev.clientX - r.left, ev.clientY - r.top];
}

// Distance from point p to segment ab.
function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function eraseAt(p) {
  const radius = Number($('#width').value) / 2 + 6;
  for (let i = strokes.length - 1; i >= 0; i--) {
    const s = strokes[i];
    const pts = s.points;
    const hit = pts.length === 1
      ? Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) <= radius + s.width / 2
      : pts.some((q, j) => j > 0 && segDist(p, pts[j - 1], q) <= radius + s.width / 2);
    if (hit) {
      erasedThisGesture.push({ stroke: s, index: i });
      strokes.splice(i, 1);
    }
  }
  redraw();
}

canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return;
  canvas.setPointerCapture(ev.pointerId);
  const p = pointFrom(ev);
  if (tool === 'eraser') {
    erasedThisGesture = [];
    eraseAt(p);
    return;
  }
  current = { color: $('#color').value, width: Number($('#width').value), points: [p] };
  redraw();
});

canvas.addEventListener('pointermove', (ev) => {
  if (tool === 'eraser' && erasedThisGesture) {
    eraseAt(pointFrom(ev));
    return;
  }
  if (!current) return;
  const events = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
  for (const e of events) current.points.push(pointFrom(e));
  redraw();
});

function endGesture() {
  if (erasedThisGesture) {
    if (erasedThisGesture.length) {
      pushHistory({ type: 'erase', items: erasedThisGesture });
      updateSVG();
    }
    erasedThisGesture = null;
    return;
  }
  if (!current) return;
  current.points = thin(current.points, 1.5);
  current.path = strokePath2D(current);
  strokes.push(current);
  pushHistory({ type: 'add', stroke: current });
  current = null;
  redraw();
  updateSVG();
}
canvas.addEventListener('pointerup', endGesture);
canvas.addEventListener('pointercancel', endGesture);

// ---------- History ----------

const undoStack = [];
function pushHistory(op) {
  undoStack.push(op);
  redoStack.length = 0;
}

function undo() {
  const op = undoStack.pop();
  if (!op) return;
  if (op.type === 'add') strokes.splice(strokes.lastIndexOf(op.stroke), 1);
  else if (op.type === 'erase') [...op.items].reverse().forEach(({ stroke, index }) => strokes.splice(index, 0, stroke));
  else if (op.type === 'clear') strokes.push(...op.items);
  redoStack.push(op);
  redraw();
  updateSVG();
}

function redo() {
  const op = redoStack.pop();
  if (!op) return;
  if (op.type === 'add') strokes.push(op.stroke);
  else if (op.type === 'erase') op.items.forEach(({ stroke }) => strokes.splice(strokes.indexOf(stroke), 1));
  else if (op.type === 'clear') strokes.length = 0;
  undoStack.push(op);
  redraw();
  updateSVG();
}

function clearAll() {
  if (!strokes.length) return;
  pushHistory({ type: 'clear', items: strokes.slice() });
  strokes.length = 0;
  redraw();
  updateSVG();
}

// ---------- Toolbar ----------

function setTool(t) {
  tool = t;
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  canvas.classList.toggle('erasing', t === 'eraser');
}
document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#clear').addEventListener('click', clearAll);

$('#copy').addEventListener('click', async () => {
  const btn = $('#copy');
  try {
    await navigator.clipboard.writeText(currentSVG());
    btn.textContent = 'Copied';
  } catch {
    btn.textContent = 'Copy failed';
  }
  setTimeout(() => (btn.textContent = 'Copy SVG'), 1200);
});

$('#download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([currentSVG()], { type: 'image/svg+xml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${view === 'ai' ? 'ai-' : ''}drawing-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

document.addEventListener('keydown', (ev) => {
  if (ev.target.closest('input, textarea, dialog')) return;
  const mod = ev.metaKey || ev.ctrlKey;
  if (mod && ev.key.toLowerCase() === 'z') {
    ev.preventDefault();
    ev.shiftKey ? redo() : undo();
  } else if (!mod && ev.key === 'p') setTool('pen');
  else if (!mod && ev.key === 'e') setTool('eraser');
});


// ---------- Gemini key ----------

// The key is read from this origin's storage, including the keys saved by the owner's other sites on the same
// GitHub Pages origin, so a device that already has one does not need it again.
const KEY_STORE = 'canvai-gemini-key';
const MODEL_STORE = 'canvai-gemini-model';
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const lsPut = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };

function storedKey() {
  const own = lsGet(KEY_STORE);
  if (own) return own;
  const lab = lsGet('intuition-gemini-key');
  if (lab) return lab;
  try { return JSON.parse(lsGet('vw-settings') || '{}').geminiKey || ''; } catch { return ''; }
}

// A one-time setup link (#gemini=KEY) saves the key and removes it from the address bar.
(function readKeyFromHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  const k = h.get('gemini');
  if (!k) return;
  lsPut(KEY_STORE, k);
  lsPut(MODEL_STORE, '');
  h.delete('gemini');
  const rest = h.toString();
  history.replaceState(null, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
})();

const HOST = 'generativelanguage.googleapis.com';

// Models that are listed for the key but refused when used are skipped until an expiry: a month for retired models,
// a day for models the key has no quota for (a free-tier key on a paid-only model), so a later billing change is seen.
const BAD_MODELS_STORE = 'canvai-bad-models-v2';
const badMap = () => { try { return JSON.parse(lsGet(BAD_MODELS_STORE) || '{}'); } catch { return {}; } };
const badModels = () => Object.entries(badMap()).filter(([, until]) => until > Date.now()).map(([m]) => m);
const markBad = (m, days = 30) => lsPut(BAD_MODELS_STORE, JSON.stringify({ ...badMap(), [m]: Date.now() + days * 864e5 }));
// A 429 whose quota limit is 0 means the key can never use this model, as opposed to a temporary rate limit.
const noQuota = (status, msg) => status === 429 && /limit:\s*0\b/.test(msg);
// Reads a replacement such as "use models/gemini-4-carbon" from a Gemini error message.
const suggestedModel = (msg) => (String(msg).match(/use\s+models\/([\w.-]+)/i) || [])[1] || '';
const refusedModel = (status, msg) => status === 404 || /no longer available|not found|deprecated|not supported/i.test(msg);
const SOCKET = `wss://${HOST}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`;

// Returns the newest model that supports live conversation, preferring native audio.
async function findModel(key) {
  let res;
  try {
    res = await fetch(`https://${HOST}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  } catch {
    throw new Error('Gemini could not be reached.');
  }
  if (!res.ok) throw new Error(res.status === 400 || res.status === 403 ? 'Gemini did not accept this key.' : `Gemini answered ${res.status}.`);
  const bad = badModels();
  const models = ((await res.json()).models || []).filter((m) => (m.supportedGenerationMethods || []).includes('bidiGenerateContent') && !bad.includes(m.name.replace(/^models\//, '')));
  if (!models.length) throw new Error('This key has no live-conversation model.');
  const rank = (m) => (/native-audio/.test(m.name) ? 2 : 0) + (/preview/.test(m.name) ? 0 : 1);
  models.sort((a, b) => rank(b) - rank(a) || b.name.localeCompare(a.name));
  return models[0].name.replace(/^models\//, '');
}

function askForKey() {
  return new Promise((resolve) => {
    const dlg = $('#keyDialog');
    const form = $('#keyForm');
    const err = $('#keyErr');
    err.textContent = '';
    form.k.value = '';
    const onSubmit = async (ev) => {
      if (ev.submitter?.value !== 'ok') return;
      ev.preventDefault();
      const k = form.k.value.trim();
      err.textContent = 'Checking...';
      try {
        const model = await findModel(k);
        lsPut(KEY_STORE, k);
        lsPut(MODEL_STORE, model);
        cleanup();
        dlg.close();
        resolve(k);
      } catch (e) {
        err.textContent = e.message;
      }
    };
    const onClose = () => { cleanup(); resolve(''); };
    const cleanup = () => {
      form.removeEventListener('submit', onSubmit);
      dlg.removeEventListener('close', onClose);
    };
    form.addEventListener('submit', onSubmit);
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

// ---------- Gemini Live ----------

const RULES = `You are a friendly creative partner looking at a drawing canvas with the user, talking live by voice.
- You receive a picture of the canvas each time it changes. Treat it as what the user is drawing right now.
- Keep answers short and conversational (one to three sentences) unless asked for more.
- Comment on, guess, or help improve the drawing when asked. If they ask what you see, describe it plainly.
- Do not describe every frame unprompted; speak when the user talks to you or asks a question.
- If you are not sure what something is, say so and guess.
- When the user asks to clean up, redraw, polish, vectorize or make the drawing nice (optionally in a style), call beautify_drawing with the style they asked for. It takes about half a minute; say briefly that you are on it, and tell them when it is done.`;

const BEAUTIFY_TOOL = {
  name: 'beautify_drawing',
  description: 'Redraws the rough sketch on the canvas as a clean, polished SVG illustration, shown in the AI version tab.',
  parameters: {
    type: 'OBJECT',
    properties: { style: { type: 'STRING', description: 'Optional style, for example "flat icon", "line art", "colorful cartoon", "technical diagram".' } },
  },
};

const panel = $('#talkPanel');
const talkBtn = $('#talk');
const statusEl = $('#talkStatus');
const logEl = $('#talkLog');
let live = null;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const setStatus = (s) => (statusEl.textContent = s);

let lastLine = null;
function say(who, text) {
  if (!text) return;
  if (lastLine && lastLine.who === who && !lastLine.done) lastLine.text += text;
  else {
    lastLine = { who, text, done: false, el: document.createElement('p') };
    lastLine.el.className = who;
    logEl.appendChild(lastLine.el);
  }
  const label = { you: 'You', gemini: 'Gemini' }[who];
  lastLine.el.innerHTML = label ? `<b>${label}</b> ${esc(lastLine.text.trim())}` : esc(lastLine.text);
  logEl.scrollTop = logEl.scrollHeight;
}
const closeLine = () => { if (lastLine) lastLine.done = true; };
const note = (t) => { closeLine(); say('note', t); closeLine(); };

function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Averages microphone samples down to 16 kHz, 16-bit PCM, as Gemini expects.
function toPcm16(samples, rate) {
  const step = rate / 16000;
  const out = new Int16Array(Math.floor(samples.length / step));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    let n = 0;
    for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step) && j < samples.length; j++, n++) sum += samples[j];
    const v = Math.max(-1, Math.min(1, n ? sum / n : 0));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return new Uint8Array(out.buffer);
}

// Renders the strokes on white at up to maxSide px and returns base64 JPEG.
function snapshot(maxSide = 768) {
  const scale = Math.min(1, maxSide / Math.max(size.w, size.h, 1));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(size.w * scale));
  c.height = Math.max(1, Math.round(size.h * scale));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.scale(scale, scale);
  for (const s of strokes) drawStroke(g, s);
  return c.toDataURL('image/jpeg', 0.8).split(',')[1];
}

let snapTimer = null;
function scheduleSnapshot() {
  if (!live?.ready) return;
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => live?.ready && live.image(snapshot()), 400);
}

async function connect(key) {
  let model = lsGet(MODEL_STORE);
  try {
    if (!model) {
      model = await findModel(key);
      lsPut(MODEL_STORE, model);
    }
  } catch (e) {
    setStatus('Not connected');
    note(e.message);
    return null;
  }
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  ac.resume();
  const out = ac.createGain();
  out.gain.value = 0.8;
  out.connect(ac.destination);
  const playing = new Set();
  let playAt = 0;
  let mic = null;
  const ws = new WebSocket(`${SOCKET}?key=${encodeURIComponent(key)}`);
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

  const session = {
    model,
    ready: false,
    closing: false,
    text(t) {
      send({ clientContent: { turns: [{ role: 'user', parts: [{ text: t }] }], turnComplete: true } });
    },
    image(b64) {
      send({ realtimeInput: { video: { data: b64, mimeType: 'image/jpeg' } } });
    },
    toolResponse(id, name, response) {
      send({ toolResponse: { functionResponses: [{ id, name, response }] } });
    },
    close() {
      session.closing = true;
      mic?.getTracks().forEach((t) => t.stop());
      playing.forEach((s) => s.stop());
      if (ws.readyState <= 1) ws.close();
      ac.close();
    },
  };

  function playPcm(b64) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const pcm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
    const buf = ac.createBuffer(1, pcm.length, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(out);
    playAt = Math.max(playAt, ac.currentTime + 0.05);
    src.start(playAt);
    playAt += buf.duration;
    playing.add(src);
    src.onended = () => playing.delete(src);
  }

  async function startMic() {
    setStatus('Allow the microphone, or type');
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      await ac.audioWorklet.addModule(`pcm-capture.js${new URL(import.meta.url).search}`);
      const node = new AudioWorkletNode(ac, 'canvai-capture');
      ac.createMediaStreamSource(mic).connect(node);
      let chunks = [];
      let count = 0;
      node.port.onmessage = (ev) => {
        chunks.push(ev.data);
        count += ev.data.length;
        if (count < ac.sampleRate / 10 || ws.readyState !== 1) return;
        const all = new Float32Array(count);
        let at = 0;
        for (const c of chunks) { all.set(c, at); at += c.length; }
        chunks = [];
        count = 0;
        send({ realtimeInput: { audio: { data: base64(toPcm16(all, ac.sampleRate)), mimeType: 'audio/pcm;rate=16000' } } });
      };
      setStatus('Listening');
    } catch {
      note('The microphone is blocked for this site, so type instead.');
      setStatus('Type a message');
    }
  }

  ws.onopen = () => {
    send({
      setup: {
        model: `models/${model}`,
        generationConfig: { responseModalities: ['AUDIO'] },
        systemInstruction: { parts: [{ text: RULES }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        tools: [{ functionDeclarations: [BEAUTIFY_TOOL] }],
      },
    });
  };
  ws.onmessage = async (ev) => {
    let msg;
    try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text()); } catch { return; }
    if (msg.setupComplete) {
      session.ready = true;
      session.image(snapshot());
      startMic();
      note('Connected. Draw and talk; Gemini sees the canvas.');
      return;
    }
    if (msg.toolCall) {
      for (const fc of msg.toolCall.functionCalls || []) {
        if (fc.name !== BEAUTIFY_TOOL.name) {
          session.toolResponse(fc.id, fc.name, { error: 'Unknown tool' });
          continue;
        }
        note(`Gemini is redrawing the sketch${fc.args?.style ? ` (${fc.args.style})` : ''}...`);
        beautify(fc.args?.style || '').then(
          (title) => session.toolResponse(fc.id, fc.name, { result: `Done. The clean SVG is now shown in the AI version tab. It depicts: ${title || 'the sketch'}.` }),
          (e) => session.toolResponse(fc.id, fc.name, { error: e.message }),
        );
      }
      return;
    }
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.inputTranscription?.text) say('you', sc.inputTranscription.text);
    if (sc.outputTranscription?.text) say('gemini', sc.outputTranscription.text);
    for (const p of sc.modelTurn?.parts || []) {
      if (p.inlineData?.data) { playPcm(p.inlineData.data); setStatus('Speaking'); }
    }
    if (sc.interrupted) { playing.forEach((s) => s.stop()); playAt = 0; }
    if (sc.turnComplete) { closeLine(); setStatus(mic ? 'Listening' : 'Type a message'); }
  };
  ws.onclose = (ev) => {
    if (!session.ready) {
      lsPut(MODEL_STORE, '');
      if (refusedModel(0, ev.reason)) {
        markBad(model);
        const next = suggestedModel(ev.reason);
        if (next) lsPut(MODEL_STORE, next);
        note('That model is no longer available; press Talk to Gemini again to use another one.');
      }
      setStatus('Not connected');
      note(ev.reason || 'Gemini closed the connection. Check the key.');
    } else if (!session.closing) {
      setStatus('Ended');
      note(`The connection closed${ev.reason ? `: ${ev.reason}` : ''} (code ${ev.code}).`);
    }
    if (live === session) stopTalk(false);
  };
  return session;
}

async function startTalk() {
  let key = storedKey();
  if (!key) key = await askForKey();
  if (!key) return;
  panel.hidden = false;
  talkBtn.classList.add('on');
  talkBtn.textContent = 'End talk';
  logEl.innerHTML = '';
  lastLine = null;
  setStatus('Connecting...');
  const s = await connect(key);
  if (!s) { stopTalk(false); return; }
  live = s;
}

function stopTalk(hide = true) {
  const s = live;
  live = null;
  s?.close();
  talkBtn.classList.remove('on');
  talkBtn.textContent = 'Talk to Gemini';
  if (hide) panel.hidden = true;
}

talkBtn.addEventListener('click', () => (live || talkBtn.classList.contains('on') ? stopTalk() : startTalk()));
$('#talkEnd').addEventListener('click', () => stopTalk());
$('#talkForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const t = ev.target.t.value.trim();
  if (!t || !live?.ready) return;
  ev.target.t.value = '';
  closeLine();
  say('you', t);
  closeLine();
  live.text(t);
});

// ---------- AI redraw ----------

// Picks the strongest text-and-vision model the key can use for generateContent: highest version, Pro over Flash.
const SVG_MODEL_STORE = 'canvai-svg-model';
async function findSvgModel(key) {
  const res = await fetch(`https://${HOST}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
  if (!res.ok) throw new Error(res.status === 400 || res.status === 403 ? 'Gemini did not accept this key.' : `Gemini answered ${res.status}.`);
  const models = ((await res.json()).models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /^gemini-\d/.test(n) && !/(live|tts|image|audio|embed|lite|robotics|computer|nano|thinking-exp)/.test(n))
    .filter((n) => !badModels().includes(n));
  if (!models.length) throw new Error('This key has no suitable Gemini model.');
  const score = (n) => {
    const v = parseFloat(n.match(/^gemini-(\d+(?:\.\d+)?)/)[1]);
    return v * 100 + (/pro/.test(n) ? 20 : /flash/.test(n) ? 10 : 0) + (/preview|exp/.test(n) ? 0 : 1) - (/-\d{2}-\d{2}$|-\d{3}$/.test(n) ? 0.5 : 0);
  };
  models.sort((a, b) => score(b) - score(a));
  return models;
}

// Removes anything executable or external from model-written SVG before it is shown.
function cleanTree(svg) {
  svg.querySelectorAll('script, foreignObject, iframe, object, embed, audio, video').forEach((n) => n.remove());
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      const v = a.value.trim().toLowerCase();
      if (a.name.toLowerCase().startsWith('on')) el.removeAttribute(a.name);
      else if (/href$/i.test(a.name) && !v.startsWith('#')) el.removeAttribute(a.name);
      else if (/url\(\s*['"]?(?!#)/i.test(v)) el.removeAttribute(a.name);
    }
  }
  svg.setAttribute('viewBox', svg.getAttribute('viewBox') || `0 0 ${size.w} ${size.h}`);
  svg.setAttribute('width', size.w);
  svg.setAttribute('height', size.h);
  return svg;
}

function sanitizeSVG(text) {
  const m = text.match(/<svg[\s\S]*<\/svg>/i);
  if (!m) throw new Error('Gemini did not return an SVG.');
  const doc = new DOMParser().parseFromString(m[0], 'image/svg+xml');
  if (doc.querySelector('parsererror')) throw new Error('Gemini returned SVG that does not parse. Try again.');
  const svg = cleanTree(doc.documentElement);
  return { svg: new XMLSerializer().serializeToString(svg), title: svg.querySelector('title')?.textContent?.trim() || '' };
}

// Renders an unfinished SVG while it streams in: cuts at the last complete tag and lets the forgiving HTML parser
// close whatever is still open. Returns the markup and how many drawable elements it has so far.
function partialSVG(text) {
  const at = text.search(/<svg[\s>]/i);
  const cut = text.lastIndexOf('>');
  if (at < 0 || cut < at) return null;
  const svg = new DOMParser().parseFromString(text.slice(at, cut + 1), 'text/html').querySelector('svg');
  if (!svg) return null;
  cleanTree(svg);
  return { svg: svg.outerHTML, shapes: svg.querySelectorAll('path, circle, ellipse, rect, line, polyline, polygon, text').length };
}

// Ways to ask for little or no thinking; model generations accept different ones. The first a model accepts is kept.
const THINKING = [{ thinkingLevel: 'minimal' }, { thinkingLevel: 'low' }, { thinkingBudget: 0 }, null];
const THINKING_STORE = 'canvai-thinking';
const thinkingFor = (m) => { try { return JSON.parse(lsGet(THINKING_STORE) || '{}')[m] || 0; } catch { return 0; } };
const setThinkingFor = (m, i) => { let all = {}; try { all = JSON.parse(lsGet(THINKING_STORE) || '{}'); } catch {} lsPut(THINKING_STORE, JSON.stringify({ ...all, [m]: i })); };

// Timestamped steps of the current redraw, shown in the code pane when it fails and logged to the console.
let redrawLog = [];
let redrawStart = 0;
function rlog(msg) {
  const line = `${((Date.now() - redrawStart) / 1000).toFixed(1)}s  ${msg}`;
  redrawLog.push(line);
  console.log(`[canvai] ${line}`);
}

const parseChunk = (chunk) => (chunk.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
const usageLine = (u) => (u ? `tokens: in ${u.promptTokenCount ?? '?'}, thinking ${u.thoughtsTokenCount ?? 0}, out ${u.candidatesTokenCount ?? '?'}` : 'no usage reported');

// Runs one generateContent call, streamed or not, passing the answer text so far to onText.
// Resolves to { ok, text } or { ok: false, status, msg }; status 0 means the connection itself failed.
async function streamSVG(model, key, parts, onText, stream = true) {
  for (let t = thinkingFor(model); t < THINKING.length; t++) {
    const generationConfig = { temperature: 0.4, maxOutputTokens: 32768 };
    if (THINKING[t]) generationConfig.thinkingConfig = THINKING[t];
    rlog(`${model} ${stream ? 'streaming' : 'single request'}, thinking ${JSON.stringify(THINKING[t])}`);
    let res;
    try {
      res = await fetch(`https://${HOST}/v1beta/models/${model}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
      });
    } catch (e) {
      rlog(`connection failed before a response: ${e.message}`);
      return { ok: false, status: 0, msg: `Connection failed: ${e.message}` };
    }
    rlog(`HTTP ${res.status}`);
    if (!res.ok) {
      const msg = (await res.json().catch(() => ({}))).error?.message || `Gemini answered ${res.status}.`;
      rlog(`error: ${msg.slice(0, 200)}`);
      if (res.status === 400 && /thinking/i.test(msg)) continue;
      return { ok: false, status: res.status, msg };
    }
    setThinkingFor(model, t);
    if (!stream) {
      try {
        const data = await res.json();
        rlog(`answer received, ${usageLine(data.usageMetadata)}`);
        const text = parseChunk(data);
        onText(text);
        return { ok: true, text };
      } catch (e) {
        rlog(`connection failed while receiving: ${e.message}`);
        return { ok: false, status: 0, msg: `Connection failed: ${e.message}` };
      }
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let text = '';
    let usage = null;
    let chunks = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          let chunk;
          try { chunk = JSON.parse(line.slice(5)); } catch { continue; }
          if (chunk.error) {
            rlog(`error in stream: ${chunk.error.message}`);
            return { ok: false, status: chunk.error.code || 500, msg: chunk.error.message || 'Gemini stopped with an error.' };
          }
          if (!chunks++) rlog('first data');
          usage = chunk.usageMetadata || usage;
          const add = parseChunk(chunk);
          if (add) {
            if (!text) rlog('first text');
            text += add;
            onText(text);
          }
        }
      }
    } catch (e) {
      rlog(`connection dropped after ${text.length} characters: ${e.message}`);
      return { ok: false, status: 0, msg: `Connection dropped: ${e.message}` };
    }
    rlog(`stream finished, ${text.length} characters, ${usageLine(usage)}`);
    return { ok: true, text };
  }
  return { ok: false, status: 400, msg: 'Gemini refused every thinking setting.' };
}

function beautifyPrompt(style) {
  const w = size.w;
  const h = size.h;
  return `You are an expert vector illustrator. The image is a rough hand-drawn sketch on a ${w}x${h} canvas, and below is the same sketch as raw SVG strokes with exact coordinates.

Redraw it as a clean, polished SVG:
- Work out what each part of the sketch depicts and draw that thing well, as a skilled illustrator would.
- Keep the composition: same objects in the same places at about the same sizes, so the result lines up with the sketch.
- Straighten lines that are meant to be straight; make intended circles, ellipses, rectangles, arrows and polygons geometrically clean; close shapes that are meant to be closed; make symmetric things symmetric.
- Turn handwritten words into <text> with a clean system font (font-family="-apple-system, Helvetica, Arial, sans-serif").
- Use a consistent stroke weight and a small, harmonious palette; add fills where they help. Keep the background transparent.
- Style: ${style || 'clean, modern flat illustration'}.

Technical rules: root element <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">. First child: <title> with a short description of what it shows. Use only shapes, paths, text, groups, gradients, defs and clip paths. No scripts, no foreignObject, no external images, links or fonts. Keep the markup compact so it is quick to write: integer coordinates, no comments, no unneeded groups, defs or attributes; short ids on groups for logical parts. Output only the SVG, no explanation, no markdown fence.

Rough sketch strokes:
${toSVG()}`;
}

const aiStatus = $('#aiStatus');
const beautifyBtn = $('#beautify');
let beautifying = null;

async function beautify(style) {
  if (beautifying) return beautifying;
  beautifying = (async () => {
    const fail = (msg) => {
      aiStatus.classList.add('err');
      aiStatus.textContent = msg;
      throw new Error(msg);
    };
    if (!strokes.length) fail('Draw something first.');
    let key = storedKey();
    if (!key) key = await askForKey();
    if (!key) fail('A Gemini key is needed for the AI version.');
    beautifyBtn.disabled = true;
    aiStatus.classList.remove('err');
    const started = Date.now();
    redrawStart = started;
    redrawLog = [];
    const secs = () => ((Date.now() - started) / 1000).toFixed(1);
    let firstAt = '';
    const tick = setInterval(() => (aiStatus.textContent = firstAt ? `Drawing... ${secs()}s` : `Thinking... ${secs()}s`), 250);
    let lastPaint = 0;
    // Shows the SVG as it arrives, at most a few times a second.
    const onText = (text) => {
      code.textContent = text;
      const now = Date.now();
      if (now - lastPaint < 150) return;
      lastPaint = now;
      const part = partialSVG(text);
      if (!part || !part.shapes) return;
      if (!firstAt) firstAt = secs();
      view = 'ai';
      preview.innerHTML = part.svg;
      document.querySelectorAll('.tab').forEach((t) => {
        t.classList.toggle('active', t.dataset.view === 'ai');
        if (t.dataset.view === 'ai') t.disabled = false;
      });
    };
    try {
      const parts = [{ inlineData: { mimeType: 'image/jpeg', data: snapshot(1024) } }, { text: beautifyPrompt(style) }];
      const saved = lsGet(SVG_MODEL_STORE);
      let queue = saved && !badModels().includes(saved) ? [saved] : await findSvgModel(key);
      let model = '';
      let text = null;
      const retried = new Set();
      const noStream = new Set();
      for (let attempt = 0; attempt < 8 && queue.length; attempt++) {
        model = queue.shift();
        const r = await streamSVG(model, key, parts, onText, !noStream.has(model));
        if (r.ok) {
          text = r.text;
          lsPut(SVG_MODEL_STORE, model);
          break;
        }
        const { status, msg } = r;
        if (status === 0 && !noStream.has(model)) {
          noStream.add(model);
          queue.unshift(model);
          aiStatus.textContent = 'Connection dropped, retrying without streaming...';
          continue;
        }
        if (status === 0) throw new Error(msg);
        // A busy model (503, high demand) is retried once after a pause, then another model is tried; it is not skipped later.
        const busy = status === 503 || /high demand|overloaded|unavailable/i.test(msg);
        if (busy) {
          if (!retried.has(model)) {
            retried.add(model);
            queue.unshift(model);
            aiStatus.textContent = `${model} is busy, retrying...`;
            await new Promise((r2) => setTimeout(r2, 2000));
          } else {
            if (!queue.length) queue = (await findSvgModel(key)).filter((m) => !retried.has(m));
            if (!queue.length) throw new Error(msg);
          }
          continue;
        }
        const zero = noQuota(status, msg);
        if (!zero && status !== 429 && !refusedModel(status, msg)) throw new Error(msg);
        lsPut(SVG_MODEL_STORE, '');
        if (zero || status !== 429) markBad(model, zero ? 1 : 30);
        if (!queue.length) queue = await findSvgModel(key);
        // No quota on a Pro model usually means a free-tier key, so the other Pro models are skipped too.
        if (zero && /pro/.test(model)) queue = queue.filter((m) => !/pro/.test(m));
        const next = zero || status === 429 ? '' : suggestedModel(msg);
        queue = [...new Set([next, ...queue].filter((m) => m && m !== model && !badModels().includes(m)))];
        if (!queue.length) throw new Error(msg);
      }
      if (text === null) throw new Error('No Gemini model on this key accepted the request.');
      const { svg, title } = sanitizeSVG(text);
      aiSVG = svg;
      view = 'ai';
      showView();
      rlog('done');
      aiStatus.textContent = `${title || 'Done'} (${model}: first shapes ${firstAt || secs()}s, done ${secs()}s)`;
      aiStatus.title = redrawLog.join('\n');
      return title;
    } catch (e) {
      if (!aiSVG) view = 'sketch';
      showView();
      rlog(`failed: ${e.message}`);
      code.textContent = `Redraw log:\n${redrawLog.join('\n')}`;
      aiStatus.classList.add('err');
      aiStatus.textContent = e.message;
      throw e;
    } finally {
      clearInterval(tick);
      beautifyBtn.disabled = false;
    }
  })();
  try {
    return await beautifying;
  } finally {
    beautifying = null;
  }
}

beautifyBtn.addEventListener('click', () => beautify($('#style').value.trim()).catch(() => {}));
$('#style').addEventListener('keydown', (ev) => ev.key === 'Enter' && beautifyBtn.click());
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  view = t.dataset.view;
  showView();
}));

showView();
