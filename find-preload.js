// The find bar's only bridge to the main process: search the active page, step between matches, close,
// and hear the match count and when the bar is shown again.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('findBar', {
  // again: step through the matches of the current text rather than start a new search.
  search: (text, { forward = true, again = false } = {}) => ipcRenderer.send('find', String(text), { forward: !!forward, again: !!again }),
  close: () => ipcRenderer.send('find-close'),
  onResult: (fn) => ipcRenderer.on('find-result', (_e, r) => fn(r)),
  onShow: (fn) => ipcRenderer.on('find-show', () => fn()),
});
