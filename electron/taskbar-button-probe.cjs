function createTaskbarButtonProbe({ createWorker, onError = console.error, timeout = 2500 }) {
  let worker, retiring, timer, pending = false, result, resultAt = 0, verified, disposed = false;
  let failures = 0, retryAt = 0, lastErrorAt = -Infinity;
  function stop() {
    clearTimeout(timer); timer = undefined; pending = false; result = undefined; verified = undefined;
    const previous = worker;
    worker = undefined;
    if (!previous) return;
    try {
      // A blocked native call may delay termination; never accumulate replacement threads.
      const termination = Promise.resolve(previous.terminate()).catch(() => {});
      retiring = termination;
      void termination.then(() => { if (retiring === termination) retiring = undefined; });
    } catch { /* An already-exited worker needs no further cleanup. */ }
  }
  function fail(error) {
    stop();
    retryAt = Date.now() + Math.min(5000, 250 * 2 ** Math.min(failures++, 5));
    if (Date.now() - lastErrorAt >= 30000) {
      lastErrorAt = Date.now();
      onError('Taskbar button accessibility will retry:', error);
    }
  }
  function prepare() {
    if (disposed || worker || retiring || Date.now() < retryAt) return;
    try {
      const current = createWorker();
      worker = current;
      current.on('message', message => {
        if (worker !== current || !pending) return;
        if (message?.error) { fail(new Error(message.error)); return; }
        clearTimeout(timer); timer = undefined; pending = false;
        failures = 0; retryAt = 0;
        result = message?.button?.bounds;
        resultAt = Date.now();
        verified = message?.verified?.length ? { title: message.title, handles: new Set(message.verified) } : undefined;
      });
      current.on('error', error => { if (worker === current) fail(error); });
      current.on('exit', code => { if (worker === current) fail(new Error(`Taskbar button worker exited (${code})`)); });
      current.unref();
    } catch (error) { fail(error); }
  }
  return {
    prepare,
    check(point, popupHandles, title) {
      prepare();
      if (!worker || pending) return;
      pending = true;
      timer = setTimeout(() => fail(new Error('Taskbar button lookup timed out')), timeout);
      timer.unref?.();
      try {
        const request = { point, appId: 'local.shengban.karaoke' };
        if (popupHandles?.length) Object.assign(request, { popupHandles, title });
        worker.postMessage(request);
      }
      catch (error) { fail(error); }
    },
    read() { return Date.now() - resultAt < 600 ? result : undefined; },
    verifiedPreview(handle, title) {
      return Boolean(verified && Date.now() - resultAt < 600 && verified.title === title && verified.handles.has(handle));
    },
    clear() { result = undefined; },
    reset() { stop(); disposed = false; failures = 0; retryAt = 0; },
    resume() { if (disposed) { disposed = false; failures = 0; retryAt = 0; prepare(); } },
    dispose() { disposed = true; stop(); },
  };
}

module.exports = { createTaskbarButtonProbe };
