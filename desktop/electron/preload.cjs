const { contextBridge, ipcRenderer } = require('electron');

function bridge(svc) {
  return {
    hasKey: () => ipcRenderer.invoke('api:hasKey', svc),
    setKey: (key) => ipcRenderer.invoke('api:setKey', svc, key),
    clearKey: () => ipcRenderer.invoke('api:clearKey', svc),
    get: (route) => ipcRenderer.invoke('api:get', svc, route),
  };
}

contextBridge.exposeInMainWorld('pitShell', {
  platform: process.platform,
  onPortList: (cb) => ipcRenderer.on('serial:ports', (_e, ports) => cb(ports)),
  choosePort: (portId) => ipcRenderer.send('serial:choose', portId),
  // API keys stay in the main process; the page can only save, clear, or use them
  match13: bridge('match13'),
  tba: bridge('tba'),
  setFullScreen: (on) => ipcRenderer.send('win:fullscreen', !!on),
  openStream: (url) => ipcRenderer.send('stream:open', String(url)),
  savePdf: (name) => ipcRenderer.invoke('pdf:save', name),
});
