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

// The page scripts are copied together so app.js can import its modules; query strings are kept by the import.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvai-'));
for (const f of fs.readdirSync(new URL('../web/', import.meta.url))) {
  if (f.endsWith('.js')) fs.copyFileSync(new URL(`../web/${f}`, import.meta.url), path.join(dir, f));
}
fs.writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }');
await import(path.join(dir, 'app.js'));
console.log('web/app.js loads without throwing');
