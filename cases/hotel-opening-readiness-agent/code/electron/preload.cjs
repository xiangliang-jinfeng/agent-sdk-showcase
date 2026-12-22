// Electron loads sandboxed preload scripts as CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

const agent = Object.freeze({
  getStatus: () => ipcRenderer.invoke("aurevia-opening:get-runtime-status"),
  getResources: () => ipcRenderer.invoke("aurevia-opening:get-agent-resources"),
  run: (payload) => ipcRenderer.invoke("aurevia-opening:run-agent", payload),
  cancel: (requestId) => ipcRenderer.invoke("aurevia-opening:cancel-agent", requestId),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("aurevia-opening:agent-event", listener);
    return () => ipcRenderer.removeListener("aurevia-opening:agent-event", listener);
  },
});

const dingtalk = Object.freeze({
  getStatus: () => ipcRenderer.invoke("aurevia-opening:dingtalk-status"),
  save: (payload) => ipcRenderer.invoke("aurevia-opening:dingtalk-save", payload),
  test: () => ipcRenderer.invoke("aurevia-opening:dingtalk-test"),
  send: (payload) => ipcRenderer.invoke("aurevia-opening:dingtalk-send", payload),
  disconnect: () => ipcRenderer.invoke("aurevia-opening:dingtalk-disconnect"),
});

const documents = Object.freeze({
  export: (payload) => ipcRenderer.invoke("aurevia-opening:export-agent-document", payload),
});

contextBridge.exposeInMainWorld("desktopShell", Object.freeze({
  isDesktop: true,
  platform: process.platform,
  agent,
  dingtalk,
  documents,
}));
