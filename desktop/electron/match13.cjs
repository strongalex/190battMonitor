// Calls to the Match13 API, made here in the main process for two reasons:
// the API sends no CORS headers, so the page cannot call it, and the API key
// must never reach the page. The key is stored encrypted with the operating
// system's own protection (DPAPI on Windows, Keychain on macOS) when it can be.
const { app, ipcMain, net, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const HOST = 'https://actions.match13.com';
const KEY_FORMAT = /^m13_[a-z]+_[A-Za-z0-9_-]{8,200}$/;

// The only routes the app needs. Anything else is refused.
const ROUTES = [
  /^\/v1\/events\/\d{4}[a-z0-9_-]+\/matches$/,
  /^\/v1\/teams\/\d{1,5}\/years\/\d{4}\/events$/,
];

const keyFile = () => path.join(app.getPath('userData'), 'match13-key.json');
const cache = new Map(); // route → { etag, body }, so an unchanged answer costs no download

function readKey() {
  try {
    const saved = JSON.parse(fs.readFileSync(keyFile(), 'utf8'));
    if (saved.encrypted) return safeStorage.decryptString(Buffer.from(saved.data, 'base64'));
    return typeof saved.data === 'string' ? saved.data : null;
  } catch {
    return null;
  }
}

function writeKey(key) {
  const encrypted = safeStorage.isEncryptionAvailable();
  const data = encrypted ? safeStorage.encryptString(key).toString('base64') : key;
  fs.mkdirSync(path.dirname(keyFile()), { recursive: true });
  fs.writeFileSync(keyFile(), JSON.stringify({ encrypted, data }), { mode: 0o600 });
}

/** Only this app's own page may ask. */
function trusted(event, devUrl) {
  const url = event.senderFrame?.url ?? '';
  return url.startsWith('file://') || (devUrl && url.startsWith(devUrl));
}

function register(devUrl) {
  ipcMain.handle('m13:hasKey', (e) => trusted(e, devUrl) && readKey() !== null);

  ipcMain.handle('m13:setKey', (e, key) => {
    if (!trusted(e, devUrl) || typeof key !== 'string') return false;
    const clean = key.trim().replace(/^Bearer\s+/i, '');
    if (!KEY_FORMAT.test(clean)) return false;
    writeKey(clean);
    cache.clear();
    return true;
  });

  ipcMain.handle('m13:clearKey', (e) => {
    if (!trusted(e, devUrl)) return;
    try { fs.unlinkSync(keyFile()); } catch { /* already gone */ }
    cache.clear();
  });

  ipcMain.handle('m13:get', async (e, route) => {
    if (!trusted(e, devUrl) || typeof route !== 'string' || !ROUTES.some((r) => r.test(route))) {
      return { status: 0, body: null, error: 'That request is not one this app makes.' };
    }
    const key = readKey();
    if (!key) return { status: 401, body: null };
    const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json' };
    const held = cache.get(route);
    if (held) headers['If-None-Match'] = held.etag;
    try {
      const res = await net.fetch(HOST + route, { headers });
      const meta = { remaining: res.headers.get('x-ratelimit-remaining'), retryAfter: res.headers.get('retry-after') };
      if (res.status === 304 && held) return { status: 200, body: held.body, ...meta };
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch { /* not JSON */ }
      const etag = res.headers.get('etag');
      if (res.status === 200 && etag) cache.set(route, { etag, body });
      return { status: res.status, body, ...meta };
    } catch (err) {
      return { status: 0, body: null, error: String(err && err.message ? err.message : err) };
    }
  });
}

module.exports = { register };
