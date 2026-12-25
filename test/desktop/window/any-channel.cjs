// A test's second preload (`any-channel.ts`): any channel by name, which no `window.host` offers. Plain CommonJS, since a
// sandboxed preload loads no TypeScript.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("anyChannel", {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (channel, heard) => void ipcRenderer.on(channel, (_event, payload) => heard(payload)),
});
