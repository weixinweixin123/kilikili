const { createWorkspaceStore } = require('./workspace-store.cjs');

function createPlaybackWorkspace({ filePath, normalizeWorkspace, portableWorkspace, samePlayback, onChange,
  onSynced, isClosing, hasRequest }) {
  const store = createWorkspaceStore(filePath, normalizeWorkspace);
  let workspace;
  let sample;
  let ready = false;
  let playbackRevision = 0;

  function matchingSample() {
    if (!sample || sample.mode !== workspace?.mode) return;
    const queue = workspace.queue;
    const selected = workspace.mode === 'listen' && queue?.tracks[queue.index];
    if (!selected || selected.url === sample.track.url) return sample;
  }

  function record(mode, track, time, paused) {
    const changedTrack = sample?.track.url !== track.url || sample.mode !== mode;
    const elapsed = changedTrack ? Infinity : Math.abs(time - sample.time);
    if (mode === 'listen' && paused && (sample?.paused === false || elapsed > 0.5)) onChange();
    sample = { mode, track, time, paused, at: elapsed > 0.05 ? Date.now() : sample.at };
  }

  function snapshot() {
    if (!workspace) return;
    const selected = workspace.queue?.tracks[workspace.queue.index];
    const position = matchingSample() ?? workspace.playback;
    if (workspace.mode === 'listen' && (position?.track ?? selected)?.kind === 'local') return;
    const playback = workspace.mode === 'listen' && position ? { track: position.track, time: position.time } : null;
    return portableWorkspace({ ...workspace, playback });
  }

  async function persist(next) {
    const previous = workspace;
    workspace = next;
    try { return await store.save(next); }
    catch (error) {
      if (workspace === next) workspace = previous;
      throw error;
    }
  }

  async function apply(remote, expected) {
    if (!ready || isClosing() || !workspace || sample || hasRequest() || !samePlayback(snapshot(), expected)) return;
    const hasTrack = Boolean(remote.playback || remote.queue);
    const next = normalizeWorkspace({ ...workspace, ...remote, mode: hasTrack ? 'listen' : workspace.mode,
      playback: hasTrack || workspace.mode === 'listen' ? remote.playback : workspace.playback });
    // Browsing another playlist during the write must still deliver the new playback state.
    const revision = ++playbackRevision;
    await persist(next);
    if (playbackRevision === revision && !hasRequest() && !sample && !isClosing()) onSynced(remote);
    return remote;
  }

  async function save(state) {
    if (isClosing()) return workspace;
    const next = normalizeWorkspace(state);
    const changed = workspace && !samePlayback(portableWorkspace(next), portableWorkspace(workspace));
    next.playbackUpdatedAt = changed ? Date.now() : workspace?.playbackUpdatedAt;
    playbackRevision++;
    const saved = await persist(next);
    if (changed || !ready) onChange();
    ready = true;
    return saved;
  }

  async function saveView(view) {
    if (!ready || isClosing()) return;
    const { listenPage, selectedPlaylistId, qqAccountPlaylist } = normalizeWorkspace({
      mode: workspace.mode, listenPage: view?.listenPage, selectedPlaylistId: view?.selectedPlaylistId,
      qqAccountPlaylist: view?.qqAccountPlaylist,
    });
    await persist({ ...workspace, listenPage, selectedPlaylistId, qqAccountPlaylist });
  }

  async function flush() {
    // A late sample from the previous song must not overwrite a newly selected queue entry on exit.
    const playback = matchingSample();
    if (playback) await store.save({ ...workspace, playback,
      playbackUpdatedAt: Math.max(workspace.playbackUpdatedAt || 0, playback.at) });
    await store.flush();
  }

  return {
    async load() {
      workspace = await store.load();
      playbackRevision++;
      return workspace;
    },
    save, saveView, record, flush,
    sync: {
      snapshot, apply,
      updatedAt: () => Math.max(workspace?.playbackUpdatedAt || 0,
        workspace?.mode === 'listen' ? matchingSample()?.at ?? 0 : 0),
    },
  };
}

module.exports = { createPlaybackWorkspace };
