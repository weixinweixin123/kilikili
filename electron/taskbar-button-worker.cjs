const { parentPort } = require('node:worker_threads');
const { createTaskbarButtonReader } = require('./taskbar-button-reader.cjs');

// Accessibility calls can wait on Explorer; never run them on Electron's UI thread.
const reader = createTaskbarButtonReader();
parentPort.on('message', ({ point, appId }) => {
  try { parentPort.postMessage({ point, button: reader.hitTest(point, appId) }); }
  catch (error) { parentPort.postMessage({ point, button: null, error: error.message }); }
});
parentPort.on('close', () => reader.dispose());
