const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pitShell', {
  platform: process.platform,
  onPortList: (cb) => ipcRenderer.on('serial:ports', (_e, ports) => cb(ports)),
  choosePort: (portId) => ipcRenderer.send('serial:choose', portId),
});
