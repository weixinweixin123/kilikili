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
- lrc-kit 1.2.1, MIT. Source: https://github.com/weirongxu/lrc-kit
  Used without source modifications to parse synchronized lyrics and timestamp offsets.
- kuromoji 0.1.2, Apache-2.0. Source: https://github.com/takuyaa/kuromoji.js
  Used with its bundled IPADIC dictionary to generate Japanese lyric readings locally.
  The dependency includes its license and dictionary notices.
- WanaKana 5.3.1, MIT. Source: https://github.com/WaniKani/WanaKana
  Used to convert kana and romanize Japanese lyric readings.
- Koffi, MIT. Source: https://github.com/Koromix/koffi
  Used to call Windows DWM/GDI for video-cover taskbar thumbnails.
- NeteaseCloudMusicApi 4.32.0, MIT. Source: https://github.com/Binaryify/NeteaseCloudMusicApi
  Used for account QR login, playlists, music search, lyrics, read-only song comments
  and authorized stream resolution.
  No HTTP API server is started. Its MIT license is included in the packaged dependency.
  Song recognition uses its bundled audio_match endpoint and unmodified audio_match_demo
  fingerprint runtime in a short-lived local worker. The demo credits
  mos9527/ncm-afp (https://github.com/mos9527/ncm-afp) and NetEase's recognition extension.
  Only locally generated fingerprints, not audio recordings, are sent for matching.
- Electron, MIT and Chromium notices. Source: https://github.com/electron/electron
  Electron's bundled LICENSE and LICENSES.chromium.html must remain with the distributed executable.
- AndroidX WebKit 1.12.1, Apache-2.0. Source: https://developer.android.com/jetpack/androidx/releases/webkit
  The Android package includes the library license as `assets/androidx-webkit-LICENSE.txt`.
- music-metadata and strtok3, MIT. Source: https://github.com/Borewit/music-metadata
  and https://github.com/Borewit/strtok3
  Used without source modifications for bounded, random-access local audio metadata reading.
- Mediabunny 1.66.5, MPL-2.0. Source: https://github.com/Vanilagy/mediabunny/tree/v1.66.5
  Used without source modifications to copy AAC audio from MP4 to M4A.
  The dependency includes its license.

## NCM Format Reference

The local NCM reader's format and audio-mask implementation are based on
taurusxin/ncmdump, https://github.com/taurusxin/ncmdump (MIT).
Only user-owned local files are read, without modifying or uploading the originals.
The upstream license is reproduced below:

MIT License

Copyright (c) [year] [fullname]

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Bilibili is an independent service. This application is not affiliated with Bilibili.
NetEase Cloud Music is an independent service. This application is not affiliated with NetEase.
The included demo melody was created for this application, not copied from a commercial recording.

## FFmpeg 9.0.2 (Windows x64)

The Windows build uses a separate, unmodified FFmpeg executable from @seankit/ffmpeg-win32-x64 (Gyan essentials build). FFmpeg is copyright the FFmpeg developers, licensed in this build under GPL-3.0-or-later. License and build details are included with the executable in resources/app.asar.unpacked/node_modules/@seankit/ffmpeg-win32-x64. [Source](https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz) · [Build information](https://www.gyan.dev/ffmpeg/builds/).
