function createTaskbarButtonProbe({ createWorker, onError = console.error, timeout = 2500 }) {
  let worker, retiring, timer, pending = false, result, resultAt = 0, disposed = false;
  let failures = 0, retryAt = 0, lastErrorAt = -Infinity;
  function stop() {
    clearTimeout(timer); timer = undefined; pending = false; result = undefined;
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
      });
      current.on('error', error => { if (worker === current) fail(error); });
      current.on('exit', code => { if (worker === current) fail(new Error(`Taskbar button worker exited (${code})`)); });
      current.unref();
    } catch (error) { fail(error); }
  }
  return {
    prepare,
    check(point) {
      prepare();
      if (!worker || pending) return;
      pending = true;
      timer = setTimeout(() => fail(new Error('Taskbar button lookup timed out')), timeout);
      timer.unref?.();
      try { worker.postMessage({ point, appId: 'local.shengban.karaoke' }); }
      catch (error) { fail(error); }
    },
    read() { return Date.now() - resultAt < 600 ? result : undefined; },
    clear() { result = undefined; },
    reset() { stop(); disposed = false; failures = 0; retryAt = 0; },
    resume() { if (disposed) { disposed = false; failures = 0; retryAt = 0; prepare(); } },
    dispose() { disposed = true; stop(); },
  };
}

module.exports = { createTaskbarButtonProbe };
