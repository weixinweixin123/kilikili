const { app, ipcMain, dialog, screen, desktopCapturer } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { allowLocalFonts } = require('./font-access.cjs');
const { exportRecording, allowMicrophone } = require('./recording.cjs');

function registerRecordingIpc({
  handle, mainWindow, appUrl, songRecognition, isAppPage, trusted, allowedSource, readSource, ses,
  getSourceView, hasMediaFrame,
}) {
  let armedUntil = 0;
  let microphoneArmedUntil = 0;
  let recordingDirty = false;
  let savingRecording = false;
  const disarm = () => { armedUntil = 0; };
  const canGrant = (contents, permission, details) =>
    (permission === 'display-capture' && details?.isMainFrame === true && isAppPage(contents, details.requestingUrl)) ||
    (contents === getSourceView()?.webContents && permission === 'fullscreen' && allowedSource(contents.getURL()));
  const microphoneArmed = () => Date.now() < microphoneArmedUntil || songRecognition.microphoneAllowed();
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(canGrant(contents, permission, details) || (permission === 'local-fonts' &&
      allowLocalFonts(contents, mainWindow.webContents, details, appUrl)) || (permission === 'media' &&
      isAppPage(contents, details?.requestingUrl) && allowMicrophone(contents, mainWindow.webContents, details, microphoneArmed())));
  });
  ses.setPermissionCheckHandler((contents, permission, _origin, details) => canGrant(contents, permission, details) ||
    (permission === 'local-fonts' && allowLocalFonts(contents, mainWindow.webContents, details, appUrl)) ||
    (permission === 'media' && isAppPage(contents, details?.requestingUrl) &&
      allowMicrophone(contents, mainWindow.webContents, details, microphoneArmed(), true)));
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const fromApp = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      const contents = mainWindow.webContents;
      return request.frame === contents.mainFrame && isAppPage(contents, request.frame.url);
    };
    if (!fromApp() || !request.audioRequested) { callback(null); return; }
    const recognitionId = songRecognition.takeSystemCapture();
    if (recognitionId) {
      void desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then(sources => {
        if (!fromApp() || !songRecognition.current(recognitionId) || !sources[0]) { callback(null); return; }
        // Windows loopback is used only for explicitly requested recognition.
        callback({ video: sources[0], audio: 'loopback' });
      }).catch(() => callback(null));
      return;
    }
    const sourceView = getSourceView();
    if (!sourceView || sourceView.webContents.isDestroyed() ||
        Date.now() > armedUntil || !hasMediaFrame()) {
      callback(null);
      return;
    }
    armedUntil = 0;
    try {
      // Capture only the current video WebContents.
      callback({ video: request.frame, audio: sourceView.webContents.mainFrame, enableLocalEcho: false });
    } catch {
      callback(null);
    }
  });
  handle('capture:arm', async () => {
    await readSource();
    if (!hasMediaFrame()) throw new Error('请先在视频页面选择并播放伴奏');
    armedUntil = Date.now() + 5000;
    return true;
  });
  handle('capture:disarm', disarm);
  handle('microphone:arm', () => { microphoneArmedUntil = Date.now() + 60000; });
  handle('microphone:disarm', () => { microphoneArmedUntil = 0; });
  handle('recognition:begin', mode => {
    if (recordingDirty) throw new Error('请先结束当前录音');
    return songRecognition.begin(mode);
  });
  handle('recognition:cancel', id => songRecognition.cancel(id));
  handle('recognition:match', (id, samples) => songRecognition.recognize(id, samples));
  mainWindow.webContents.on('did-start-loading', () => songRecognition.dispose());
  mainWindow.webContents.on('render-process-gone', () => songRecognition.dispose());
  mainWindow.on('closed', () => songRecognition.dispose());
  ipcMain.on('recording:guard', (event, dirty) => {
    if (trusted(event)) recordingDirty = dirty === true;
  });
  handle('recording:save', async (bytes, title) => {
    if (savingRecording) throw new Error('正在保存录音，请稍候');
    savingRecording = true;
    try {
      return await exportRecording({
        bytes, title,
        choosePath: (filename) => dialog.showSaveDialog(mainWindow, {
          title: '保存录音', defaultPath: path.join(app.getPath('music'), filename),
          filters: [{ name: 'WAV 音频', extensions: ['wav'] }],
          properties: ['showOverwriteConfirmation'],
        }),
        writeFile: fs.writeFile,
      });
    } finally { savingRecording = false; }
  });

  return { disarm, isDirty: () => recordingDirty, isSaving: () => savingRecording };
}

module.exports = { registerRecordingIpc };
