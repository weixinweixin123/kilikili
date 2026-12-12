const { parentPort } = require('node:worker_threads');
const { createTaskbarButtonReader } = require('./taskbar-button-reader.cjs');

// Accessibility calls can wait on Explorer; never run them on Electron's UI thread.
const reader = createTaskbarButtonReader();
parentPort.on('message', ({ point, appId, popupHandles = [], title }) => {
  try {
    const button = point ? reader.hitTest(point, appId) : null;
    const verified = popupHandles.filter(handle => reader.ownsThumbnail(handle, title));
    parentPort.postMessage({ point, button, title, verified });
  }
  catch (error) { parentPort.postMessage({ point, button: null, error: error.message }); }
});
parentPort.on('close', () => reader.dispose());
