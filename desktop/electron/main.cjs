// Desktop shell. The page talks to the monitor through Web Serial; this
// file only opens the window and lets the page pick a serial port.
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');

const dev = process.argv.includes('--dev');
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
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; });
}

ipcMain.on('serial:choose', (_e, portId) => {
  if (pickPort) pickPort(typeof portId === 'string' ? portId : '');
  pickPort = null;
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
