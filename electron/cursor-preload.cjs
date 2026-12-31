// The transparent window can receive display points only. It has no desktop API.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cabinCursor', {
    subscribe(callback) {
        ipcRenderer.on('cursor:points', (_, points) => callback(points));
    },
});
