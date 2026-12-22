// Electron loads sandboxed preload scripts as CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

const agent = Object.freeze({
  getStatus: () => ipcRenderer.invoke("hotel-workspace:get-runtime-status"),
  getResources: () => ipcRenderer.invoke("hotel-workspace:get-agent-resources"),
  run: (payload) => ipcRenderer.invoke("hotel-workspace:run-agent", payload),
  cancel: (requestId) => ipcRenderer.invoke("hotel-workspace:cancel-agent", requestId),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("hotel-workspace:agent-event", listener);
    return () => ipcRenderer.removeListener("hotel-workspace:agent-event", listener);
  },
});

contextBridge.exposeInMainWorld("desktopShell", Object.freeze({
  isDesktop: true,
  platform: process.platform,
  agent,
}));
