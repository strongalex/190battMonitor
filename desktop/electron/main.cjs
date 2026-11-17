// Desktop shell. The page talks to the monitor through Web Serial; this
// file opens the window, lets the page pick a serial port, and makes the
// Match13 and The Blue Alliance calls (see apis.cjs).
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const apis = require('./apis.cjs');

const dev = process.argv.includes('--dev');
const page = path.join(__dirname, '..', 'dist', 'index.html');
const icon = path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

// Only one window may hold the serial port. A second launch, say from a
// double-clicked shortcut, brings the open window forward instead.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});
if (process.platform === 'win32') app.setAppUserModelId('org.team190.pitbatteries');
// The app was called Pit Batteries before it became Gompei Power. Electron
// names the folder that holds the catalog, history, settings and saved API
// keys after the app, so it is pinned to the old name: renaming must never
// leave a team's data behind.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'Pit Batteries'));
let win = null;
let pickPort = null;   // callback waiting for the user's choice
let ports = [];

function sendPorts() {
  if (win && pickPort) win.webContents.send('serial:ports', ports);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Gompei Power',
    icon,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#1c1c1e',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  win.setMenuBarVisibility(false);

  const ses = win.webContents.session;
  // Only serial ports, and only for this app's own page.
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'serial');
  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial');
  // the livestream may go full screen; nothing else is granted
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(wc === win?.webContents && permission === 'fullscreen'));

  ses.on('select-serial-port', (event, portList, _wc, callback) => {
    event.preventDefault();
    if (pickPort) pickPort('');
    pickPort = callback;
    ports = portList;
    sendPorts();
  });
  ses.on('serial-port-added', (_e, port) => {
    ports = [...ports.filter((p) => p.portId !== port.portId), port];
    sendPorts();
  });
  ses.on('serial-port-removed', (_e, port) => {
    ports = ports.filter((p) => p.portId !== port.portId);
    sendPorts();
  });

  ses.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.youtube-nocookie.com/*', 'https://www.youtube.com/*'] },
    (details, callback) => {
      const headers = details.requestHeaders;
      if (!headers.Referer) headers.Referer = 'https://github.com/strongalex/190battMonitor';
      callback({ requestHeaders: headers });
    },
  );

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (dev) win.loadURL('http://localhost:5190');
  else win.loadFile(page);
  win.on('closed', () => { win = null; });
}

// Twitch will not play inside another app's page, so streams can open in
// a window of their own. Only YouTube and Twitch pages.
ipcMain.on('stream:open', (_e, url) => {
  let u;
  try { u = new URL(String(url)); } catch { return; }
  const hosts = ['www.twitch.tv', 'twitch.tv', 'www.youtube.com', 'youtube.com'];
  if (u.protocol !== 'https:' || !hosts.includes(u.hostname)) return;
  const w = new BrowserWindow({ width: 1280, height: 760, title: 'Livestream', autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  w.loadURL(u.toString());
});

// Reports and labels: print the page as it shows on paper, and save it.
ipcMain.handle('pdf:save', async (e, name) => {
  if (!win || e.sender !== win.webContents) return null;
  const safe = String(name || 'Gompei Power').replace(/[^\w .-]+/g, '').slice(0, 80) || 'Gompei Power';
  const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'Letter', margins: { marginType: 'default' } });
  const r = await dialog.showSaveDialog(win, { defaultPath: `${safe}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, pdf);
  return r.filePath;
});

ipcMain.on('serial:choose', (_e, portId) => {
  if (pickPort) pickPort(typeof portId === 'string' ? portId : '');
  pickPort = null;
});

apis.register(dev ? 'http://localhost:5190' : null);

app.whenReady().then(() => {
  if (!dev && !fs.existsSync(page)) {
    dialog.showErrorBox('Gompei Power is not built yet', 'Open a terminal in the desktop folder and run:\n\n  npm run build\n\nThen open the app again.');
    app.quit();
    return;
  }
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
