/* The bridge of "Report a Bug" (desktop/electron-report.cjs) for the app's own
   window: the splash (file:) and the app's local server. Any other page that
   the window shows gets nothing. */
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:' || location.hostname === '127.0.0.1') {
  contextBridge.exposeInMainWorld('publikReportBridge', {
    info: ipcRenderer.sendSync('publik-report:info'),
    send: (report) => ipcRenderer.invoke('publik-report:send', report),
    keep: (draft) => ipcRenderer.send('publik-report:draft', draft),
    onOpen: (open) => {
      ipcRenderer.on('publik-report:open', () => open());
      ipcRenderer.send('publik-report:ready');
    },
  });
}
