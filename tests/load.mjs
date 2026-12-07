// Imports web/app.js against a minimal stand-in DOM so a script that throws while loading fails the deploy.
import fs from 'fs';
import os from 'os';
import path from 'path';

const stub = () => new Proxy(function () {}, {
  get: (t, k) => {
    if (k === Symbol.toPrimitive) return () => '';
    if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, width: 800, height: 600 });
    if (k === 'value') return '4';
    if (k === 'querySelectorAll') return () => [];
    return stub();
  },
  set: () => true,
  apply: () => stub(),
  construct: () => stub(),
});
globalThis.document = stub();
globalThis.window = stub();
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '', pathname: '/', search: '' };
globalThis.ResizeObserver = class { observe() {} };

const copy = path.join(os.tmpdir(), `canvai-app-${process.pid}.mjs`);
fs.copyFileSync(new URL('../web/app.js', import.meta.url), copy);
await import(copy);
console.log('web/app.js loads without throwing');
