// Desktop shell. The page talks to the monitor through Web Serial; this
// file opens the window, lets the page pick a serial port, and makes the
// Match13 calls for the battery plan (see match13.cjs).
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const match13 = require('./match13.cjs');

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
    title: 'Pit Batteries',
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

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (dev) win.loadURL('http://localhost:5190');
  else win.loadFile(page);
  win.on('closed', () => { win = null; });
}

ipcMain.on('serial:choose', (_e, portId) => {
  if (pickPort) pickPort(typeof portId === 'string' ? portId : '');
  pickPort = null;
});

match13.register(dev ? 'http://localhost:5190' : null);

app.whenReady().then(() => {
  if (!dev && !fs.existsSync(page)) {
    dialog.showErrorBox('Pit Batteries is not built yet', 'Open a terminal in the desktop folder and run:\n\n  npm run build\n\nThen open the app again.');
    app.quit();
    return;
  }
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
