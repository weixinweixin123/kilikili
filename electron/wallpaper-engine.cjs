const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { promisify } = require('node:util');

const SCHEME = 'kilikili-wallpaper';
const installRetryMs = 60_000;
const engines = ['wallpaper64.exe', 'wallpaper32.exe'];
const images = { '.avif': 'image/avif', '.bmp': 'image/bmp', '.gif': 'image/gif', '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const videos = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg' };
const run = promisify(execFile);

function drivePath(value) {
  return typeof value === 'string' && /^[a-z]:[\\/][^<>:"|?*\x00-\x1f]*$/i.test(value);
}

function wallpaperPath(output) {
  const wide = Buffer.isBuffer(output) && (output[0] === 0xff && output[1] === 0xfe || output[1] === 0 && output[3] === 0);
  return String(wide ? output.toString('utf16le') : output).split(/\r?\n/)
    .map(line => line.trim().replace(/^"(.*)"$/, '$1')).find(drivePath) ?? '';
}

function steamLibraryPaths(content) {
  return [...content.matchAll(/"(?:path|\d+)"\s*"((?:[^"\\]|\\.)*)"/gi)]
    .map(([, value]) => value.replaceAll('\\\\', '\\')).filter(drivePath);
}

async function readText(file, limit = 1024 * 1024) {
  const info = await fs.stat(file).catch(() => null);
  return info?.isFile() && info.size <= limit ? fs.readFile(file, 'utf8').catch(() => '') : '';
}

async function installation(directory) {
  if (!drivePath(directory)) return null;
  const available = await Promise.all(engines.map(async name => {
    const executable = path.join(directory, name);
    return (await fs.stat(executable).catch(() => null))?.isFile() ? name : null;
  }));
  const files = available.filter(Boolean);
  return files.length ? { directory, files } : null;
}

function inside(directory, file) {
  const relative = path.relative(directory, file);
  return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function mediaFile(candidate, directory) {
  const file = await fs.realpath(candidate).catch(() => null);
  if (!file || directory && !inside(directory, file)) return null;
  const extension = path.extname(file).toLowerCase();
  const type = images[extension] || videos[extension];
  if (!type) return null;
  const info = await fs.stat(file).catch(() => null);
  if (!info?.isFile() || !info.size) return null;
  return { file, type, revision: `${info.size}:${info.mtimeMs}` };
}

async function projectMedia(directory, name) {
  if (typeof name !== 'string' || !name || path.win32.isAbsolute(name) || name.includes(':')) return null;
  const candidate = path.resolve(directory, name.replaceAll('\\', '/'));
  return inside(directory, candidate) ? mediaFile(candidate, directory) : null;
}

async function resolveWallpaper(file) {
  const info = await fs.stat(file).catch(() => null);
  if (!info) return null;
  const directory = await fs.realpath(info.isDirectory() ? file : path.dirname(file)).catch(() => null);
  if (!directory) return null;
  let project;
  const projectName = path.basename(file).toLowerCase() === 'project.json' ? file : path.join(directory, 'project.json');
  try { project = JSON.parse((await readText(projectName)).replace(/^\uFEFF/, '')); }
  catch { /* Direct media and project previews still work without metadata. */ }

  const source = await mediaFile(file) || await projectMedia(directory, project?.file);
  const title = typeof project?.title === 'string' ? project.title.trim().slice(0, 120) : '';
  if (source?.type.startsWith('image/')) return { kind: 'image', source, title };

  let preview;
  for (const name of [project?.preview, 'preview.jpg', 'preview.png', 'preview.webp', 'preview.gif', 'preview.jpeg', 'preview.avif']) {
    const candidate = await projectMedia(directory, name);
    if (candidate?.type.startsWith('image/')) { preview = candidate; break; }
  }
  if (source) return { kind: 'video', source, preview, title };
  return preview ? { kind: 'preview', source: preview, title } : null;
}

function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1 };
  const range = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!range || !range[1] && !range[2]) return null;
  const [, first, last] = range;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  return start <= end ? { start, end } : null;
}

async function serveWallpaper(request, asset) {
  if (!asset || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
  const info = await fs.stat(asset.file).catch(() => null);
  if (!info?.isFile() || !info.size) return new Response(null, { status: 404 });

  const range = request.headers.get('range');
  const bytes = byteRange(range, info.size);
  const headers = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Type': asset.type, 'X-Content-Type-Options': 'nosniff' };
  if (!bytes) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${info.size}` } });
  if (range) headers['Content-Range'] = `bytes ${bytes.start}-${bytes.end}/${info.size}`;
  headers['Content-Length'] = String(bytes.end - bytes.start + 1);
  const stream = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(asset.file, { ...bytes, signal: request.signal }), {
    strategy: { highWaterMark: 128 * 1024, size: chunk => chunk.byteLength },
  });
  return new Response(stream, { status: range ? 206 : 200, headers });
}

function createWallpaperEngine({ loadDirectory, exec = run, platform = process.platform, env = process.env }) {
  const systemTool = name => path.join(env.SystemRoot || 'C:\\Windows', 'System32', name);
  async function output(file, args) {
    const { stdout } = await exec(file, args, { windowsHide: true, timeout: 5000, maxBuffer: 256 * 1024, encoding: 'buffer' });
    return stdout;
  }

  async function steamPath(key, name, registryView = []) {
    const result = await output(systemTool('reg.exe'), ['query', key, '/v', name, ...registryView]).catch(() => '');
    return String(result).match(/\bREG_(?:EXPAND_)?SZ[ \t]+([^\r\n]+)/i)?.[1]?.trim();
  }

  async function findInstallation() {
    const chosen = await installation(await loadDirectory());
    if (chosen) return chosen;
    const [userSteam, machineSteam, uninstall] = await Promise.all([
      steamPath('HKCU\\Software\\Valve\\Steam', 'SteamPath'),
      steamPath('HKLM\\Software\\Valve\\Steam', 'InstallPath', ['/reg:32']),
      steamPath('HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 431960', 'InstallLocation', ['/reg:32']),
    ]);
    const direct = await installation(uninstall);
    if (direct) return direct;
    const steamRoots = [userSteam, machineSteam, env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Steam'),
      env.ProgramFiles && path.join(env.ProgramFiles, 'Steam')].filter(drivePath);
    const libraries = new Set(steamRoots);
    for (const root of libraries) {
      const candidate = await installation(path.join(root, 'steamapps', 'common', 'wallpaper_engine'));
      if (candidate) return candidate;
      // Only the Steam installation roots contain the index of additional libraries.
      if (!steamRoots.includes(root)) continue;
      for (const library of steamLibraryPaths(await readText(path.join(root, 'steamapps', 'libraryfolders.vdf')))) libraries.add(library);
    }
    return null;
  }

  let cachedInstall, findAfter = 0, pending, currentMedia;
  const media = new Map();
  function publish(wallpaper) {
    const { source, preview, title, kind } = wallpaper;
    const signature = JSON.stringify(wallpaper);
    if (currentMedia?.signature === signature) return currentMedia.state;
    media.clear();
    const expose = asset => {
      const url = `${SCHEME}://media/${randomUUID()}`;
      media.set(url, asset);
      return url;
    };
    const state = { status: 'ready', media: { kind, title, url: expose(source), ...(preview && { preview: expose(preview) }) } };
    currentMedia = { signature, state };
    return state;
  }

  async function read(force) {
    if (platform !== 'win32') return { status: 'unsupported' };
    if (force || Date.now() >= findAfter) {
      cachedInstall = await findInstallation();
      findAfter = Date.now() + installRetryMs;
    }
    if (!cachedInstall) return { status: 'missing' };
    const tasks = String(await output(systemTool('tasklist.exe'), ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq wallpaper*']));
    const executable = cachedInstall.files.find(name => tasks.toLowerCase().includes(`"${name}"`));
    if (!executable) return { status: 'stopped' };
    const file = wallpaperPath(await output(path.join(cachedInstall.directory, executable), ['-control', 'getWallpaper']));
    if (!file) return { status: 'empty' };
    const wallpaper = await resolveWallpaper(file);
    return wallpaper ? publish(wallpaper) : { status: 'no-preview' };
  }

  return {
    async acceptsDirectory(directory) { return Boolean(await installation(directory)); },
    async current(force = false) {
      if (force && pending) await pending;
      pending ??= read(force).catch(() => ({ status: 'unavailable' })).then(state => {
        if (state.status !== 'ready') { media.clear(); currentMedia = undefined; }
        return state;
      }).finally(() => { pending = undefined; });
      return pending;
    },
    handle: request => serveWallpaper(request, media.get(request.url)),
  };
}

module.exports = { SCHEME, createWallpaperEngine, wallpaperPath, steamLibraryPaths, resolveWallpaper };
