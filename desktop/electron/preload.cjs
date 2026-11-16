const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pitShell', {
  platform: process.platform,
  onPortList: (cb) => ipcRenderer.on('serial:ports', (_e, ports) => cb(ports)),
  choosePort: (portId) => ipcRenderer.send('serial:choose', portId),
  // the API key stays in the main process; the page can only save, clear, or use it
  match13: {
    hasKey: () => ipcRenderer.invoke('m13:hasKey'),
    setKey: (key) => ipcRenderer.invoke('m13:setKey', key),
    clearKey: () => ipcRenderer.invoke('m13:clearKey'),
    get: (route) => ipcRenderer.invoke('m13:get', route),
  },
});
