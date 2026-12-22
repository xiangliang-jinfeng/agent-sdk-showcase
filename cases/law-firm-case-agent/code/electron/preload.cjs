/* eslint-disable @typescript-eslint/no-require-imports */
const { contextBridge, ipcRenderer } = require("electron");

const agent = Object.freeze({
  getStatus: () => ipcRenderer.invoke("lvshu:get-runtime-status"),
  run: (payload) => ipcRenderer.invoke("lvshu:run-workflow", payload),
  cancel: (requestId) => ipcRenderer.invoke("lvshu:cancel", requestId),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("lvshu:agent-event", listener);
    return () => ipcRenderer.removeListener("lvshu:agent-event", listener);
  },
});

contextBridge.exposeInMainWorld("lvshuWorkspace", Object.freeze({
  agent,
  getWorkspace: () => ipcRenderer.invoke("lvshu:get-workspace"),
  createClient: (payload) => ipcRenderer.invoke("lvshu:create-client", payload),
  createMatter: (payload) => ipcRenderer.invoke("lvshu:create-matter", payload),
  createLead: (payload) => ipcRenderer.invoke("lvshu:create-lead", payload),
  updateWorkItem: (workItemId, patch) => ipcRenderer.invoke("lvshu:update-work-item", workItemId, patch),
  importMatterMaterials: (matterId, materials) => ipcRenderer.invoke("lvshu:import-matter-materials", matterId, materials),
  getLegalProviders: () => ipcRenderer.invoke("lvshu:get-legal-providers"),
  searchLegalCases: (payload) => ipcRenderer.invoke("lvshu:search-legal-cases", payload),
  getDingTalkWebhookStatus: () => ipcRenderer.invoke("lvshu:get-dingtalk-webhook-status"),
  configureDingTalkWebhook: (payload) => ipcRenderer.invoke("lvshu:configure-dingtalk-webhook", payload),
  sendDingTalkWebhook: (payload) => ipcRenderer.invoke("lvshu:send-dingtalk-webhook", payload),
}));
