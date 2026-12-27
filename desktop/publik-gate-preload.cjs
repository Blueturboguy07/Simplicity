// publik-gate-preload.cjs — the one bridge of the publik gate window (publik-gate): a button
// press reaches the main process, and "Report a Bug" (electron-report.cjs) has its own calls.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("publikGate", {
  press: (action) => ipcRenderer.send("publik-gate:press", String(action)),
});

contextBridge.exposeInMainWorld("publikReportBridge", {
  info: ipcRenderer.sendSync("publik-report:info"),
  send: (report) => ipcRenderer.invoke("publik-report:send", report),
  keep: (draft) => ipcRenderer.send("publik-report:draft", draft),
  onOpen: (open) => {
    ipcRenderer.on("publik-report:open", () => open());
    ipcRenderer.send("publik-report:ready");
  },
});
