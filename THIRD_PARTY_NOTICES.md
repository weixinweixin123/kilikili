# Third-Party Notices

This project uses:

- @soundtouchjs/audio-worklet, @soundtouchjs/worklet-base and @soundtouchjs/core, MPL-2.0.
  Upstream source: https://github.com/cutterbl/SoundTouchJS
  License: https://github.com/cutterbl/SoundTouchJS/blob/main/LICENSE
  These packages are used without source modifications. The project-owned processor
  subclasses SoundTouchProcessorBase to add output prebuffering and is bundled by Vite.
- React and React DOM, MIT. Source: https://github.com/facebook/react
- @tanstack/react-virtual and @tanstack/virtual-core, MIT.
  Source: https://github.com/TanStack/virtual
  Used without source modifications for bounded playlist rendering.
- Lucide, ISC. Source: https://github.com/lucide-icons/lucide
- Koffi, MIT. Source: https://github.com/Koromix/koffi
  Used to call Windows DWM/GDI for video-cover taskbar thumbnails.
- NeteaseCloudMusicApi 4.32.0, MIT. Source: https://github.com/Binaryify/NeteaseCloudMusicApi
  Used for account QR login, playlists, music search and authorized stream resolution.
  No HTTP API server is started. Its MIT license is included in the packaged dependency.
- Electron, MIT and Chromium notices. Source: https://github.com/electron/electron
  Electron's bundled LICENSE and LICENSES.chromium.html must remain with the distributed executable.

Bilibili is an independent service. This application is not affiliated with Bilibili.
NetEase Cloud Music is an independent service. This application is not affiliated with NetEase.
The included demo melody was created for this application, not copied from a commercial recording.
