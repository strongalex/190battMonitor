// Calls to outside data services, made here in the main process. The page
// cannot make them itself (Match13 sends no CORS headers), and the API keys
// must never reach the page. Each key is stored encrypted with the operating
// system's own protection (DPAPI on Windows, Keychain on macOS) when it can be.
const { app, ipcMain, net, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const EVENT = '\\d{4}[a-z0-9_-]+';
const SERVICES = {
  // match13.com: forecasts for every match
  match13: {
    host: 'https://actions.match13.com',
    keyFormat: /^m13_[a-z]+_[A-Za-z0-9_-]{8,200}$/,
    header: (key) => ({ Authorization: `Bearer ${key}` }),
    routes: [new RegExp(`^/v1/events/${EVENT}/matches$`), /^\/v1\/teams\/\d{1,5}\/years\/\d{4}\/events$/],
  },
  // Nexus (frc.nexus): live queuing, announcements and parts requests
  nexus: {
    host: 'https://frc.nexus',
    keyFormat: /^[A-Za-z0-9_-]{12,200}$/,
    header: (key) => ({ 'Nexus-Api-Key': key }),
    routes: [new RegExp(`^/api/v1/event/${EVENT}$`)],
  },
  // The Blue Alliance: schedule times, results and rankings
  tba: {
    host: 'https://www.thebluealliance.com',
    keyFormat: /^[A-Za-z0-9]{20,128}$/,
    header: (key) => ({ 'X-TBA-Auth-Key': key }),
    routes: [
      new RegExp(`^/api/v3/event/${EVENT}(/simple|/matches/simple|/rankings)?$`),
      /^\/api\/v3\/team\/frc\d{1,5}\/events\/\d{4}\/keys$/,
    ],
  },
};

const keyFile = (svc) => path.join(app.getPath('userData'), `${svc}-key.json`);
const cache = new Map(); // svc + route → { etag, body }, so an unchanged answer costs no download

function readKey(svc) {
  try {
    const saved = JSON.parse(fs.readFileSync(keyFile(svc), 'utf8'));
    if (saved.encrypted) return safeStorage.decryptString(Buffer.from(saved.data, 'base64'));
    return typeof saved.data === 'string' ? saved.data : null;
  } catch {
    return null;
  }
}

function writeKey(svc, key) {
  const encrypted = safeStorage.isEncryptionAvailable();
  const data = encrypted ? safeStorage.encryptString(key).toString('base64') : key;
  fs.mkdirSync(path.dirname(keyFile(svc)), { recursive: true });
  fs.writeFileSync(keyFile(svc), JSON.stringify({ encrypted, data }), { mode: 0o600 });
}

function clearCache(svc) {
  for (const k of cache.keys()) if (k.startsWith(svc + ' ')) cache.delete(k);
}

/** Only this app's own page may ask. */
function trusted(event, devUrl) {
  const url = event.senderFrame?.url ?? '';
  return url.startsWith('file://') || (devUrl && url.startsWith(devUrl));
}

function register(devUrl) {
  const service = (e, svc) => (trusted(e, devUrl) && Object.hasOwn(SERVICES, svc) ? SERVICES[svc] : null);

  ipcMain.handle('api:hasKey', (e, svc) => !!service(e, svc) && readKey(svc) !== null);

  ipcMain.handle('api:setKey', (e, svc, key) => {
    const s = service(e, svc);
    if (!s || typeof key !== 'string') return false;
    const clean = key.trim().replace(/^Bearer\s+/i, '');
    if (!s.keyFormat.test(clean)) return false;
    writeKey(svc, clean);
    clearCache(svc);
    return true;
  });

  ipcMain.handle('api:clearKey', (e, svc) => {
    if (!service(e, svc)) return;
    try { fs.unlinkSync(keyFile(svc)); } catch { /* already gone */ }
    clearCache(svc);
  });

  ipcMain.handle('api:get', async (e, svc, route) => {
    const s = service(e, svc);
    if (!s || typeof route !== 'string' || !s.routes.some((r) => r.test(route))) {
      return { status: 0, body: null, error: 'That request is not one this app makes.' };
    }
    const key = readKey(svc);
    if (!key) return { status: 401, body: null };
    const headers = { ...s.header(key), Accept: 'application/json' };
    const held = cache.get(svc + ' ' + route);
    if (held) headers['If-None-Match'] = held.etag;
    try {
      const res = await net.fetch(s.host + route, { headers });
      const meta = { remaining: res.headers.get('x-ratelimit-remaining'), retryAfter: res.headers.get('retry-after') };
      if (res.status === 304 && held) return { status: 200, body: held.body, ...meta };
      const text = await res.text();
      let body = null;
      try { body = JSON.parse(text); } catch { /* not JSON */ }
      const etag = res.headers.get('etag');
      if (res.status === 200 && etag) cache.set(svc + ' ' + route, { etag, body });
      return { status: res.status, body, ...meta };
    } catch (err) {
      return { status: 0, body: null, error: String(err && err.message ? err.message : err) };
    }
  });
}

module.exports = { register };
