const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');

const methods = Object.freeze(['login_status', 'login_qr_key', 'login_qr_create', 'login_qr_check',
  'user_playlist', 'cloudsearch', 'playlist_detail', 'song_detail', 'song_url_v1',
  'lyric', 'comment_new', 'comment_floor', 'playlist_tracks', 'playlist_create', 'playlist_delete', 'playlist_name_update', 'song_order_update', 'audio_match']);

function createEndpointApi({ load = require, tokenPath = path.join(tmpdir(), 'anonymous_token') } = {}) {
  // The upstream root does this bootstrap; util/request reads it synchronously.
  fs.closeSync(fs.openSync(tokenPath, 'a'));
  const { cookieToJson } = load('NeteaseCloudMusicApi/util');
  let request;
  return Object.fromEntries(methods.map(name => {
    let endpoint;
    return [name, (data = {}) => {
      endpoint ||= load(`NeteaseCloudMusicApi/module/${name}.js`);
      const cookie = typeof data.cookie === 'string' ? cookieToJson(data.cookie) : data.cookie || {};
      return endpoint({ ...data, cookie }, (...args) => {
        request ||= load('NeteaseCloudMusicApi/util/request');
        return request(...args);
      });
    }];
  }));
}
module.exports = { createEndpointApi, methods };
