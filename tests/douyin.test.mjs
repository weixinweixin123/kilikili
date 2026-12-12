import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { canonicalDouyinUrl, douyinMediaUrl, douyinPlayerUrl, douyinPlayerVideo, douyinSourceUrl, isDouyinUrl, resolveDouyinVideo } from '../shared/douyin.mjs';
import { emptyLibrary, normalizeTrack } from '../shared/library.mjs';
import { captureLibraryEdits, checkedSyncDocument, emptySyncDocument, materializeLibrary, wireSyncDocument } from '../shared/library-sync.mjs';
import { capturePlaybackSession, portablePlayback } from '../shared/playback-sync.mjs';
import { bindingSourceId, douyinFolderLabels } from '../shared/playlist-bindings.mjs';
import { createDouyinCollections, readCollectionPage } from '../electron/douyin-collections.cjs';
import { createDouyinComments } from '../electron/douyin-comments.cjs';
import { douyinCover } from '../shared/douyin.mjs';
import { createDouyinPlayer } from '../electron/douyin-player.cjs';

const id = '7321000000000000001';
const video = `https://www.douyin.com/video/${id}`;
const short = 'https://v.douyin.com/example/';
const device = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';

test('Douyin reads video information without a playable stream and checks the video identity', async () => {
  const page = douyinPlayerUrl(video);
  const otherPage = page.replace(id, id.slice(0, -1) + '2');
  const cover = 'https://p3.douyinpic.com/test.jpg';
  let reads = 0;
  class MetadataWindow {
    destroyed = false;
    constructor() {
      const wc = this.webContents = new EventEmitter();
      wc.setWindowOpenHandler = wc.setAudioMuted = wc.setUserAgent = () => {};
      wc.getUserAgent = () => 'Test';
      wc.getURL = () => page;
      wc.loadURL = async url => assert.equal(url, page);
      wc.executeJavaScript = async script => {
        const href = ++reads === 1 ? otherPage : page;
        return runInNewContext(script, {
          location: { href },
          navigator: { mediaSession: { metadata: { artwork: [{ src: cover }] } } },
          document: { querySelector(selector) {
            if (selector === 'video') return null;
            return { textContent: selector.endsWith('video-desc') ? '视频标题' : '@演唱者' };
          } },
        });
      };
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const player = createDouyinPlayer({ BrowserWindow: MetadataWindow,
    douyin: { canonicalDouyinUrl, douyinMediaUrl, douyinPlayerUrl, douyinPlayerVideo } });
  const metadata = await player.readMetadata(video, AbortSignal.timeout(2000));
  assert.deepEqual({ ...metadata }, { page, title: '视频标题', artist: '演唱者', duration: 0, cover });
  assert.equal(reads, 2);
  await assert.rejects(player.resolve(video, AbortSignal.timeout(50)), { name: 'TimeoutError' });
});

test('Douyin cleanup requires the official missing-video prompt for the same video', async t => {
  const playerUrl = douyinPlayerUrl(video);
  for (const { name, embed, prompt, result } of [
    { name: 'available', embed: 200, result: { status: 'valid', reason: 'available' } },
    { name: 'confirmed missing', embed: 404, prompt: { text: '你要观看的视频不存在' },
      result: { status: 'invalid', reason: 'not-found' } },
    { name: 'generic error', embed: 404, prompt: { text: '加载失败' },
      result: { status: 'unknown', reason: 'unverified' } },
    { name: 'prompt from another address', embed: 410, prompt: { text: '你要观看的视频不存在', page: video + '2' },
      result: { status: 'unknown', reason: 'unverified' } },
    { name: 'hidden prompt', embed: 404, prompt: { text: '你要观看的视频不存在', hidden: true },
      result: { status: 'unknown', reason: 'unverified' } },
    { name: 'rate limited', embed: 429, result: { status: 'unknown', reason: 'rate-limited' } },
    { name: 'no connection', embed: 'ERR_INTERNET_DISCONNECTED', result: { status: 'unknown', reason: 'network' } },
  ]) {
    await t.test(name, async () => {
      const windows = [];
      class CheckWindow {
        destroyed = false;
        constructor({ show, webPreferences }) {
          assert.equal(show, false);
          assert.equal(webPreferences.sandbox, true);
          windows.push(this);
          let page = '';
          let finishMainLoad;
          const wc = this.webContents = new EventEmitter();
          wc.setWindowOpenHandler = () => {};
          wc.setAudioMuted = muted => assert.equal(muted, true);
          wc.getUserAgent = () => 'Test';
          wc.setUserAgent = () => {};
          wc.getURL = () => page;
          wc.loadURL = async url => {
            page = url;
            if (url !== playerUrl) {
              assert.equal(url, video);
              return new Promise((resolve, reject) => {
                finishMainLoad = error => error ? reject(error) : resolve();
              });
            }
            if (typeof embed === 'string') throw new Error(embed);
            wc.emit('did-navigate', null, url, embed);
            if (embed !== 200) throw new Error('HTTP error');
          };
          wc.executeJavaScript = async script => {
            if (page === playerUrl) return { page, source: 'https://example.douyinvod.com/video.mp4' };
            const context = {
              location: { href: prompt?.page ?? page },
              document: { querySelector(selector) {
                assert.equal(selector, '#douyin-right-container p[data-e2e="error-page"]');
                return { innerText: prompt.text, checkVisibility: () => !prompt.hidden };
              } },
            };
            const value = runInNewContext(script, context);
            finishMainLoad(!value.missing || value.page !== video ? new Error('Navigation ended') : undefined);
            return value;
          };
        }
        isDestroyed() { return this.destroyed; }
        destroy() { this.destroyed = true; }
      }
      const player = createDouyinPlayer({ BrowserWindow: CheckWindow,
        douyin: { canonicalDouyinUrl, douyinMediaUrl, douyinPlayerUrl, douyinPlayerVideo } });
      assert.deepEqual(await player.check(video), result);
      assert.equal(windows.length, prompt ? 2 : 1);
      assert.equal(await player.confirmMissing(video, () => false), false);
      assert.equal(windows.length, prompt ? 2 : 1);
      if (prompt) {
        assert.equal(await player.confirmMissing(video), result.status === 'invalid');
        assert.equal(windows.length, 3);
        let calls = 0;
        assert.equal(await player.confirmMissing(video, () => ++calls < 3), false);
        assert.equal(windows.length, 4);
      }
      assert.ok(windows.every(window => window.destroyed));
    });
  }
});

test('Douyin sorts across source pages and opens image comment replies with their original cursors', async t => {
  const root = '7321000000000000071';
  const nextCursor = '7321000000000000171';
  const firstReply = '7321000000000000081';
  const secondReply = '7321000000000000082';
  const wrongRoot = '7321000000000000072';
  const secondPageCursor = '7321000000000000200';
  const latest = Array.from({ length: 20 }, (_, index) => ({
    cid: String(1000 + index), aweme_id: id, text: `后续评论 ${index}`, create_time: 1000 + index,
    digg_count: index,
  }));
  const thumbnail = 'https://p3.douyinpic.com/tos-cn-i-test/comment-one~thumb.webp';
  const fullImage = 'https://p6.douyinpic.com/tos-cn-i-test/comment-one~original.webp';
  const foreignImage = 'https://p3.douyinpic.com.example/comment-one';
  const emote = 'https://p3-pc-sign.douyinpic.com/obj/test?x-expires=2111824800';
  let emoteFetches = 0;
  let totalComments = 21;
  class CommentWindow {
    destroyed = false;
    constructor({ webPreferences }) {
      assert.ok(webPreferences.sandbox);
      const wc = this.webContents = new EventEmitter();
      const debug = wc.debugger = new EventEmitter();
      const bodies = new Map();
      let replyReads = 0;
      const response = (path, body) => {
        const requestId = String(bodies.size);
        bodies.set(requestId, body);
        debug.emit('message', null, 'Network.responseReceived', {
          requestId, response: { status: 200, url: 'https://www.douyin.com/aweme/v1/web/comment/' + path },
        });
        debug.emit('message', null, 'Network.loadingFinished', { requestId });
      };
      debug.attach = () => {};
      debug.sendCommand = async (command, input) =>
        command === 'Network.getResponseBody' ? { body: bodies.get(input.requestId) } : {};
      wc.setAudioMuted = value => assert.equal(value, true);
      wc.getUserAgent = () => 'Electron/45';
      wc.setUserAgent = wc.setWindowOpenHandler = () => {};
      wc.loadURL = async input => {
        if (input === video) response('list/?cursor=0&aweme_id=' + id,
          `{"status_code":0,"comments":[{"cid":${root},"aweme_id":${id},"user":{"nickname":"作者"},"reply_comment_total":2,"digg_count":25,
            "image_list":[{"thumb_url":{"url_list":["${foreignImage}","${thumbnail}"]}},
              {"origin_url":{"url_list":["${foreignImage}"]}}]}],"total":${totalComments},"cursor":${secondPageCursor},"has_more":1}`);
      };
      wc.executeJavaScript = async script => {
        if (script.includes('lastElementChild')) {
          response('list/?cursor=' + secondPageCursor + '&aweme_id=' + id,
            JSON.stringify({ status_code: 0, comments: latest, total: totalComments, cursor: 0, has_more: 0 }));
          return;
        }
        const button = {
          textContent: '展开回复',
          scrollIntoView() {},
          getBoundingClientRect: () => ({ left: 0, top: 0, width: 20, height: 20 }),
          contains: target => target === button,
          click: () => {
            const first = replyReads++ === 0;
            const query = 'list/reply/?item_id=' + id + '&cursor=' + (first ? '0' : nextCursor) + '&comment_id=';
            const payload = `{"status_code":0,"comments":[{"cid":${first ? firstReply : secondReply},"text":"回复[微笑][微笑][未知]",
              "image_list":[{"origin_url":{"url_list":["${fullImage}"]}}]}],"cursor":${nextCursor},"has_more":${first ? 1 : 0}}`;
            response(query + wrongRoot, JSON.stringify({ status_code: 0, comments: null, cursor: 0, has_more: 0 }));
            response(query + root, payload);
          },
        };
        const row = (src, target) => ({
          querySelector: () => ({ textContent: '作者' }),
          querySelectorAll: selector => selector === 'img' ? [{ currentSrc: src }] : [target],
        });
        const rows = [row('https://p6.douyinpic.com/tos-cn-i-test/other-comment', null), row(fullImage, button)];
        const document = { querySelector: () => ({ querySelectorAll: () => rows }), elementFromPoint: () => button };
        return runInNewContext(script, { document, URL });
      };
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  const comments = createDouyinComments({ BrowserWindow: CommentWindow, douyin: { canonicalDouyinUrl, douyinCover },
    fetchEmotes: async (url, options) => {
      emoteFetches++;
      assert.equal(new URL(url).pathname, '/aweme/v1/web/emoji/list');
      assert.equal(options.credentials, 'omit');
      return Response.json({ status_code: 0, emoji_list: [
        { display_name: '[微笑]', emoji_url: { url_list: [foreignImage, emote] } },
        { display_name: '[未知]', emoji_url: { url_list: [foreignImage] } },
      ] });
    } });
  t.after(() => comments.dispose());
  const parent = await comments.get({ url: video });
  assert.deepEqual(parent.items[0].pictures, [thumbnail]);
  assert.equal(parent.items[0].message, '');
  assert.equal(emoteFetches, 0);
  const recent = await comments.get({ url: video, sort: 'new' });
  assert.deepEqual(recent.items.map(item => item.id), latest.map(item => item.cid).reverse());
  assert.equal(recent.items[0].parentCursor, secondPageCursor);
  assert.equal(recent.collectedCount, undefined);
  assert.equal(recent.hasMore, true);
  const popular = await comments.get({ url: video, sort: 'likes' });
  assert.deepEqual(popular.items.map(item => item.id), [root, ...latest.slice(1).map(item => item.cid).reverse()]);
  assert.equal(popular.items[1].parentCursor, secondPageCursor);
  const lessPopular = await comments.get({ url: video, sort: 'likes', page: 2, cursor: popular.nextCursor });
  assert.deepEqual(lessPopular.items.map(item => item.id), [latest[0].cid]);
  const older = await comments.get({ url: video, sort: 'new', page: 2, cursor: recent.nextCursor });
  assert.deepEqual(older.items.map(item => item.id), [root]);
  assert.equal(older.hasMore, false);
  const { parentPage, parentCursor } = older.items[0];
  const first = await comments.get({ url: video, root, parentPage, parentCursor });
  assert.deepEqual(first.items.map(item => item.id), [firstReply]);
  assert.deepEqual(first.items[0].pictures, [fullImage]);
  assert.deepEqual(first.items[0].emotes, [{ text: '[微笑]', url: emote }]);
  assert.equal(first.total, 2);
  assert.equal(first.nextCursor, nextCursor);
  const second = await comments.get({ url: video, root, page: 2, cursor: nextCursor });
  assert.deepEqual(second.items.map(item => item.id), [secondReply]);
  assert.deepEqual(second.items[0].emotes, first.items[0].emotes);
  assert.equal(emoteFetches, 1);
  assert.equal(second.hasMore, false);
  await assert.rejects(comments.get({ url: video, sort: 'likes', page: 2, cursor: recent.nextCursor }), /从第一页重新加载/);
  totalComments = 22;
  const refreshed = await comments.get({ url: video, sort: 'new', refresh: true });
  assert.equal(refreshed.collectedCount, 21);
  await assert.rejects(comments.get({ url: video, sort: 'new', page: 2, cursor: recent.nextCursor }), /从第一页重新加载/);
});

test('Douyin collection bindings distinguish the logged-in favorites page and individual folders', () => {
  assert.equal(bindingSourceId('douyin', 'https://www.douyin.com/user/self?showTab=favorite_collection'), 'favorites');
  assert.equal(bindingSourceId('douyin', 'https://www.douyin.com/user/another-user?showTab=favorite_collection'), '');
  assert.equal(bindingSourceId('douyin', 'favorites-0123456789abcdef01234567'), 'favorites-0123456789abcdef01234567');
  assert.equal(bindingSourceId('douyin', id), id);
  assert.equal(bindingSourceId('douyin', video), '');
  assert.equal(bindingSourceId('douyin', 'https://www.douyin.com.example/user/self?showTab=favorite_collection'), '');
  assert.deepEqual(readCollectionPage({ status_code: 0, has_more: 1, cursor: '7321000000000000001', aweme_list: [{}] }, 'aweme_list'),
    { rows: [{}], more: true, cursor: '7321000000000000001' });
  assert.throws(() => readCollectionPage({ status_code: 8, has_more: 0, aweme_list: [] }, 'aweme_list'), /暂不可用/);
});

test('Douyin account settings only return display data for the current session', async t => {
  let uid = '';
  let response;
  const session = { cookies: new EventEmitter(), fetch: async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, 'https://www.douyin.com');
    assert.equal(endpoint.pathname, '/aweme/v1/web/user/profile/self/');
    assert.equal(options.credentials, 'include');
    assert.equal(options.redirect, 'error');
    return response;
  } };
  const service = createDouyinCollections({ session, cookies: async () => uid
    ? [{ name: 'uid_tt', value: uid }, { name: 'sessionid', value: 'private-session' }] : [] });
  t.after(() => service.dispose());
  assert.deepEqual(await service.account(), { profile: null });
  uid = 'raw-account-id';
  const avatar = 'https://example.douyinpic.com/profile.jpg';
  const user = { nickname: '  歌手\n昵称  ', avatar_thumb: { url_list: ['https://example.org/invalid.png', avatar] }, private: 'ignored' };
  response = Response.json({ status_code: 0, user });
  const id = await service.accountId();
  assert.notEqual(id, uid);
  assert.deepEqual(await service.account(), { profile: { id, name: '歌手 昵称', avatar } });

  response = Response.json({ status_code: 8, status_msg: '用户未登录', user: null });
  assert.deepEqual(await service.account(), { profile: null });
  response = Response.json({ status_code: 8, status_msg: '服务暂不可用', user: null });
  assert.deepEqual(await service.account(), { profile: { id, name: '已登录抖音', avatar: '' } });

  const pending = Promise.withResolvers();
  response = pending.promise;
  const oldProfile = service.account();
  await new Promise(resolve => setImmediate(resolve));
  service.invalidateSession();
  pending.resolve(Response.json({ status_code: 0, user }));
  await assert.rejects(oldProfile, /抖音账号已变化/);
});

test('Douyin collection reads use the signed-in page and keep exact 19-digit IDs', { timeout: 15_000 }, async t => {
  const folderId = '7345613456789012345';
  const secondId = '7321000000000000019';
  const otherFolderId = '7345613456789012346';
  const name = '打歌收藏';
  let scenario = 'complete', opened = 0, graceOffset = 0;
  const changingAccount = Promise.withResolvers();
  const attempted = [];
  class FakeWindow {
    destroyed = false;
    constructor({ webPreferences }) {
      opened++;
      assert.equal(webPreferences.sandbox, true);
      const wc = this.webContents = new EventEmitter();
      const debug = wc.debugger = new EventEmitter();
      const bodies = new Map();
      let rendererReady = false, cacheDisabled = false;
      debug.attach = () => assert.equal(rendererReady, true);
      debug.sendCommand = async (command, input) => {
        if (command === 'Network.setCacheDisabled') cacheDisabled = input.cacheDisabled;
        if (command === 'Network.getResponseBody') return { body: bodies.get(input.requestId) };
        return {};
      };
      const response = (path, body, status = 200, finished = true) => {
        const requestId = String(bodies.size);
        bodies.set(requestId, body);
        debug.emit('message', null, 'Network.responseReceived', { requestId, response: { status, url: 'https://www.douyin.com' + path } });
        if (finished) debug.emit('message', null, 'Network.loadingFinished', { requestId });
      };
      wc.setAudioMuted = value => assert.equal(value, true);
      wc.setWindowOpenHandler = () => {};
      wc.loadURL = async url => {
        if (url === 'about:blank') { rendererReady = true; return; }
        assert.equal(cacheDisabled, true, 'collection checks should not use an old response from the browser cache');
        if (scenario === 'slow') t.mock.timers.tick(25_000);
        assert.equal(new URL(url).searchParams.get('showTab'), 'favorite_collection');
        if (scenario === 'renew account cookies') {
          for (const name of ['uid_tt', 'uid_tt_ss']) {
            const cookie = { name, value: uid, domain: '.douyin.com' };
            session.cookies.emit('changed', null, cookie, 'overwrite', true);
            assert.equal(this.destroyed, false, 'the old cookie is removed during renewal');
            session.cookies.emit('changed', null, cookie, 'explicit', false);
            assert.equal(this.destroyed, false, 'the renewed account cookie has the same value');
          }
        }
        if (scenario === 'waiting for new account') {
          changingAccount.resolve(this);
          return new Promise(() => {});
        }
        if (scenario === 'broken folder directory') {
          response('/aweme/v1/web/collects/list/', '{"status_code":0,"has_more":1,"cursor":1,"collects_list":[]}');
          response('/aweme/v1/web/aweme/listcollection/', '{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":' + id + '}]}');
          return;
        }
        if (scenario === 'expired session') {
          response('/aweme/v1/web/aweme/listcollection/', '', 401);
          return;
        }
        if (scenario === 'expired session in response body') {
          response('/aweme/v1/web/aweme/listcollection/', '{"status_code":8,"status_msg":"用户未登录"}');
          return;
        }
        const sameName = scenario.startsWith('same name');
        const otherCount = scenario === 'same name with empty sibling' ? 0 : 1;
        const other = sameName
          ? `,{"collects_id":${otherFolderId},"collects_name":"${name}","collects_total":${otherCount}}` : '';
        if (scenario === 'retry') response('/aweme/v1/web/collects/list/', '', 429);
        const reportsEmpty = ['empty folder', 'same name empty folder', 'prefetch with stale count', 'stale count without prefetch', 'slow first response'].includes(scenario);
        const total = scenario === 'unknown count' ? '' : `,"collects_total":${reportsEmpty ? 0 : 2}`;
        response('/aweme/v1/web/collects/list/', `{"status_code":0,"has_more":0,"cursor":0,"collects_list":[{"collects_id":${folderId},"collects_name":"${name}"${total}}${other}]}`);
        if (['prefetched folder', 'prefetch with stale count'].includes(scenario)) {
          const path = '/aweme/v1/web/collects/video/list/?collects_id=';
          response(path + otherFolderId, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${secondId}}]}`);
          response(path + folderId, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${id}},{"aweme_id":${secondId}}]}`);
        }
        if (scenario === 'all favorites' || scenario === 'empty terminal favorites page') {
          const path = '/aweme/v1/web/aweme/listcollection/';
          const rows = scenario === 'all favorites' ? [{ aweme_id: secondId }] : [];
          response(path + '?cursor=' + id, JSON.stringify({ status_code: 0, has_more: 0, aweme_list: rows }));
          response(path, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}}]}`);
        }
        if (scenario === 'pending page assets') {
          wc.emit('dom-ready');
          return new Promise(() => {});
        }
      };
      wc.executeJavaScript = async script => {
        if (scenario === 'favorites after scroll') {
          assert.ok(script.includes('scrollIntoView'));
          response('/aweme/v1/web/aweme/listcollection/', '{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":' + id + '}]}');
          return;
        }
        if (['rate limited after page one', 'service unavailable after page one'].includes(scenario) && !script.includes(name)) {
          t.mock.timers.tick(31_000);
          return;
        }
        assert.ok(script.includes(name));
        if (scenario === 'empty folder') return true;
        assert.notEqual(scenario, 'prefetched folder', 'a complete folder prefetch does not require another click');
        assert.notEqual(scenario, 'prefetch with stale count', 'a stale directory count does not require a second fetch');
        if (scenario === 'switch account') uid = 'account-b';
        if (scenario.startsWith('same name')) {
          const attempt = Number(/,(\d+)\)$/.exec(script)[1]);
          attempted.push(attempt);
          if (attempt === 0) {
            if (scenario === 'same name with empty sibling') {
              setImmediate(() => { graceOffset += 3_000; });
              return true;
            }
            response('/aweme/v1/web/collects/video/list/?collects_id=' + otherFolderId,
              '{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":"7321000000000000099"}]}');
            return true;
          }
          if (scenario === 'same name empty folder') return true;
        }
        if (scenario === 'slow') t.mock.timers.tick(25_000);
        if (scenario === 'stalled') t.mock.timers.tick(31_000);
        response('/aweme/v1/web/collects/video/list/', '{"status_code":0,"has_more":0,"cursor":0,"aweme_list":[]}');
        response('/aweme/v1/web/collects/video/list/?collects_id=7345613456789012346', '{"status_code":0,"has_more":0,"cursor":0,"aweme_list":[]}');
        const path = '/aweme/v1/web/collects/video/list/?collects_id=' + folderId;
        if (scenario === 'confirmed empty terminal page') {
          response(path + '&cursor=' + id, '{"status_code":0,"has_more":0,"aweme_list":[]}');
          response(path, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}},{"aweme_id":${secondId}}]}`);
          return true;
        }
        if (scenario === 'directory count ahead of terminal page') {
          response(path, '{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":' + secondId + '}]}');
          return true;
        }
        if (scenario === 'slow first response') {
          debug.emit('message', null, 'Network.requestWillBeSent', { requestId: 'delayed', request: { url: 'https://www.douyin.com' + path } });
          setTimeout(() => { timeOffset = 4000; }, 100);
          setTimeout(() => response(path, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${id}}]}`), 900);
          return true;
        }
        if (scenario === 'rate limited after page one') {
          response(path, '{"status_code":0,"has_more":1,"cursor":' + id + ',"aweme_list":[{"aweme_id":' + id + '}]}');
          response(path + '&cursor=' + id, '', 429, false);
          response(path + '&cursor=' + id, '{"status_code":8}');
          return true;
        }
        if (scenario === 'service unavailable after page one') {
          response(path, '{"status_code":0,"has_more":1,"cursor":' + id + ',"aweme_list":[{"aweme_id":' + id + '}]}');
          response(path + '&cursor=' + id, '', 503, false);
          return true;
        }
        if (scenario === 'retry') {
          response(path + '&cursor=0', '', 429);
          response(path + '&cursor=0', '{"status_code":8}');
        }
        response(path + '&cursor=99', '{"status_code":0,"has_more":0,"aweme_list":[]}');
        const nextPage = scenario === 'missing' ? [] : scenario === 'duplicate' ? [{ aweme_id: id }]
          : scenario === 'unavailable' ? [null] : [{ aweme_id: secondId }];
        response(path + '&cursor=' + id, JSON.stringify({ status_code: 0, has_more: 0, cursor: id, aweme_list: nextPage }));
        response(path + '&cursor=0', '{"status_code":0,"has_more":1,"cursor":' + id + ',"aweme_list":[{"aweme_id":' + id + '}]}');
        return true;
      };
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  let uid = 'account-a';
  let nextCookieRead;
  const session = { cookies: new EventEmitter() };
  const service = createDouyinCollections({ BrowserWindow: FakeWindow, session, cookies: async () => {
    const gate = nextCookieRead;
    nextCookieRead = undefined;
    if (gate) await gate;
    return [{ name: 'uid_tt', value: uid }, { name: 'uid_tt_ss', value: uid }, { name: 'sessionid', value: 'active' }];
  } });
  const [directory, sharedDirectory] = await Promise.all([service.list(), service.list()]);
  assert.equal(opened, 1, 'concurrent directory reads open a single page');
  assert.equal(sharedDirectory, directory);
  const [all, folder] = directory.items;
  assert.equal(all.id, 'favorites-' + directory.accountId);
  assert.equal(all.count, undefined);
  assert.equal(folder.id, folderId);
  assert.equal(folder.count, 2);
  const checkDirectoryAccount = await service.guardDirectoryAccount(directory.accountId);
  assert.doesNotThrow(checkDirectoryAccount);
  uid = 'account-b';
  await assert.rejects(service.guardDirectoryAccount(directory.accountId), /抖音账号已变化/);
  uid = 'account-a';
  const staleDirectory = service.list();
  service.invalidateDirectory();
  const releaseFreshRead = Promise.withResolvers();
  nextCookieRead = releaseFreshRead.promise;
  const freshDirectory = service.list();
  assert.notEqual(freshDirectory, staleDirectory, 'returning from Douyin starts a new directory read');
  await staleDirectory;
  assert.equal(service.list(), freshDirectory, 'the earlier read cannot clear the newer pending request');
  releaseFreshRead.resolve();
  assert.deepEqual(await freshDirectory, directory);
  scenario = 'broken folder directory';
  const limitedDirectory = await service.list();
  assert.deepEqual(limitedDirectory.items, [all]);
  assert.equal(limitedDirectory.accountId, directory.accountId);
  assert.match(limitedDirectory.error, /未完整读取/);
  assert.deepEqual((await service.read(all.id)).tracks.map(track => track.url), [video]);
  scenario = 'all favorites';
  const beforeFavorites = opened;
  const [allFavorites, sharedFavorites] = await Promise.all([service.read(all.id), service.read(all.id)]);
  assert.equal(sharedFavorites, allFavorites);
  assert.equal(opened, beforeFavorites + 1);
  assert.deepEqual(allFavorites.tracks.map(item => item.url), [video, 'https://www.douyin.com/video/' + secondId]);
  service.invalidateSession();
  assert.throws(checkDirectoryAccount, /抖音账号已变化/);
  assert.equal(allFavorites.isCurrent(), false, 'reopening the same account can invalidate a finished read');
  assert.equal((await service.read(all.id)).isCurrent(), true);
  scenario = 'favorites after scroll';
  assert.deepEqual((await service.read(all.id)).tracks.map(track => track.url), [video]);
  scenario = 'empty terminal favorites page';
  await assert.rejects(service.read(all.id), /未完整读取/);
  scenario = 'expired session';
  await assert.rejects(service.read(all.id), /抖音登录已失效.*重新登录/);
  scenario = 'expired session in response body';
  await assert.rejects(service.read(all.id), /抖音登录已失效.*重新登录/);
  scenario = 'empty folder';
  const { isCurrent, ...empty } = await service.read(folderId);
  assert.deepEqual(empty, { id: folderId, name, tracks: [], unavailable: 0 });
  assert.equal(isCurrent(), true);
  session.cookies.emit('changed', null, { name: 'sessionid', domain: '.douyin.com' }, 'overwrite', true);
  assert.equal(isCurrent(), true, 'routine session renewal keeps the result usable');
  scenario = 'renew account cookies';
  assert.equal((await service.read(folderId)).tracks.length, 2);
  assert.equal(isCurrent(), true, 'renewing both account cookies keeps previously read collections usable');
  session.cookies.emit('changed', null, { name: 'sessionid', domain: '.douyin.com' }, 'explicit', true);
  assert.equal(isCurrent(), false, 'logging out after reading invalidates the binding result');
  scenario = 'unknown count';
  assert.equal((await service.list()).items[1].count, undefined);
  assert.equal((await service.read(folderId)).tracks.length, 2);
  scenario = 'complete';
  const result = await service.read(folderId);
  assert.deepEqual(result.tracks.map(item => item.url), [video, 'https://www.douyin.com/video/' + secondId]);
  scenario = 'prefetched folder';
  assert.deepEqual((await service.read(folderId)).tracks, result.tracks);
  scenario = 'prefetch with stale count';
  assert.deepEqual((await service.read(folderId)).tracks, result.tracks);
  scenario = 'stale count without prefetch';
  assert.deepEqual((await service.read(folderId)).tracks, result.tracks, 'a zero directory count still requires trying to open the folder');
  scenario = 'directory count ahead of terminal page';
  const fewerVisibleTracks = await service.read(folderId);
  assert.deepEqual(fewerVisibleTracks.tracks.map(item => item.url), ['https://www.douyin.com/video/' + secondId]);
  assert.equal(fewerVisibleTracks.unavailable, 0);
  scenario = 'confirmed empty terminal page';
  assert.deepEqual((await service.read(folderId)).tracks, result.tracks);
  scenario = 'slow first response';
  const realNow = Date.now;
  let timeOffset = 0;
  const clock = t.mock.method(Date, 'now', () => realNow() + timeOffset);
  try {
    assert.deepEqual((await service.read(folderId)).tracks.map(item => item.url), [video]);
  } finally { clock.mock.restore(); }
  scenario = 'retry';
  assert.deepEqual((await service.list()), directory);
  assert.deepEqual((await service.read(folderId)).tracks, result.tracks);
  scenario = 'pending page assets';
  assert.equal((await service.list()).items[1].id, folderId);
  assert.deepEqual((await service.read(folderId)).tracks, result.tracks);
  scenario = 'unavailable';
  const withUnavailable = await service.read(folderId);
  assert.deepEqual(withUnavailable.tracks.map(item => item.url), [video]);
  assert.equal(withUnavailable.unavailable, 1);
  scenario = 'missing';
  await assert.rejects(service.read(folderId), /未完整读取/);
  scenario = 'duplicate';
  await assert.rejects(service.read(folderId), /分页没有新内容/);
  scenario = 'same name';
  const { items: sameNames } = await service.list();
  assert.equal(douyinFolderLabels(sameNames).get(folderId), `${name} · ${folderId}`);
  assert.equal(douyinFolderLabels(sameNames).get(otherFolderId), `${name} · ${otherFolderId}`);
  assert.deepEqual((await service.read(folderId)).tracks.map(item => item.url), [video, 'https://www.douyin.com/video/' + secondId]);
  assert.deepEqual(attempted, [0, 1]);
  scenario = 'same name empty folder';
  const emptyDuplicate = await service.read(folderId);
  assert.deepEqual(emptyDuplicate.tracks, [], 'the only nonempty response belongs to a different folder');
  assert.equal(emptyDuplicate.id, folderId);
  assert.deepEqual(attempted, [0, 1, 0, 1]);
  scenario = 'same name with empty sibling';
  const graceClock = t.mock.method(Date, 'now', () => realNow() + graceOffset);
  try {
    assert.deepEqual((await service.read(folderId)).tracks, result.tracks);
    assert.deepEqual(attempted.slice(-2), [0, 1]);
  } finally { graceClock.mock.restore(); }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    scenario = 'slow';
    assert.equal((await service.read(folderId)).tracks.length, 2);
    scenario = 'stalled';
    await assert.rejects(service.read(folderId), /读取超时/);
    scenario = 'rate limited after page one';
    await assert.rejects(service.read(folderId), /抖音收藏夹请求过于频繁.*稍后重试/);
    scenario = 'service unavailable after page one';
    await assert.rejects(service.read(folderId), { httpStatus: 503, message: /抖音收藏夹服务暂不可用/ });
  } finally { t.mock.timers.reset(); }
  scenario = 'switch account';
  await assert.rejects(service.read(folderId), /抖音账号已变化/);
  const windowsBeforeWrongAccount = opened;
  await assert.rejects(service.read(all.id), /绑.*使用的抖音账号/);
  assert.equal(opened, windowsBeforeWrongAccount, 'a binding for another account must not open a browser');
  scenario = 'waiting for new account';
  const interrupted = service.read(folderId);
  const hiddenWindow = await changingAccount.promise;
  uid = 'account-a';
  session.cookies.emit('changed', null, { name: 'uid_tt', value: uid, domain: '.douyin.com' }, 'explicit', false);
  await assert.rejects(interrupted, /抖音账号已变化/);
  assert.equal(hiddenWindow.isDestroyed(), true);
  scenario = 'complete';
  const afterSwitch = await service.read(folderId);
  assert.deepEqual(afterSwitch.tracks, result.tracks);
  session.cookies.emit('changed', null, { name: 'uid_tt', value: uid, domain: '.douyin.com' }, 'explicit', true);
  assert.equal(afterSwitch.isCurrent(), false, 'explicit account cookie removal invalidates the result');
  service.dispose();
});

test('Android Douyin collector waits for complete pages and keeps the selected folder and exact video IDs', async () => {
  const folderId = '7345613456789012345';
  const otherFolderId = '7345613456789012346';
  const secondId = '7321000000000000019';
  const origin = 'https://www.douyin.com';
  const selected = { childElementCount: 0, textContent: '打歌收藏', getClientRects: () => [{}],
    closest: () => selected, click: () => clicked++ };
  const other = { ...selected, closest: () => other, click: () => otherClicked++ };
  let clicked = 0, body, status, now = 0, delayedResponse;
  let otherClicked = 0, sameName = false, candidateIndex = 0, otherCount = 1;
  const location = { origin, href: origin + '/user/self' };
  let scrolled = 0;
  const document = { querySelector: () => null, querySelectorAll: selector => selector.startsWith('a,') ? sameName ? [other, selected] : [selected] : [],
    scrollingElement: { clientHeight: 800, scrollHeight: 1200, set scrollTop(_value) { scrolled++; } } };
  const source = await readFile(new URL('../mobile/android/douyin-collection.js', import.meta.url), 'utf8');
  let window;
  const read = () => window.kilikiliReadCollection(candidateIndex);
  const progress = () => read().progress;
  async function fetch(path, data, responseStatus = 200) {
    body = data;
    status = responseStatus;
    const response = await window.fetch(path);
    assert.equal(response.status, responseStatus);
    assert.equal(await response.text(), data, 'the original response must reach the page intact');
    await new Promise(resolve => setImmediate(resolve));
  }
  async function startCollection(index = 0, total = ',"collects_total":2', requestedId = folderId) {
    candidateIndex = index;
    delayedResponse = undefined;
    window = { fetch: async () => delayedResponse ?? new Response(body, { status }) };
    window.top = window;
    runInNewContext(source.replace('KILIKILI_COLLECTION_ID', JSON.stringify(requestedId)).replace('KILIKILI_COLLECTION_ATTEMPT', String(index)), { window, location, URL, document,
      XMLHttpRequest: class { open() {} send() {} }, Date: { now: () => now } });
    const duplicate = sameName ? `,{"collects_id":${otherFolderId},"collects_name":"打歌收藏","collects_total":${otherCount}}` : '';
    await fetch('/aweme/v1/web/collects/list/',
      '{"status_code":0,"has_more":0,"collects_list":[{"collects_id":' + folderId + ',"collects_name":"打歌收藏"' + total + '}' + duplicate + ']}');
  }
  const videos = '/aweme/v1/web/collects/video/list/?collects_id=';
  await startCollection(0, '', 'favorites-0123456789abcdef01234567');
  assert.equal(progress(), 0);
  assert.equal(scrolled, 1, 'scrolling can trigger the initial favorites request');
  await fetch('/aweme/v1/web/aweme/listcollection/', '{"status_code":0,"has_more":0,"aweme_list":[]}');
  assert.equal(read().tracks.length, 0);
  await startCollection();
  await fetch(videos + otherFolderId, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${secondId}}]}`);
  await fetch(videos + folderId, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${id}},{"aweme_id":${secondId}}]}`);
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  assert.equal(clicked, 0, 'a complete prefetch can be used after the directory confirms the folder ID');
  await startCollection(0, ',"collects_total":"0"');
  assert.equal(read().tracks, undefined);
  now += 3000;
  assert.equal(read().tracks.length, 0);
  assert.equal(clicked, 1);
  await startCollection(0, ',"collects_total":"0"');
  await fetch(videos + folderId, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${id}}]}`);
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video]);
  assert.equal(clicked, 1);
  await startCollection(0, ',"collects_total":"0"');
  assert.equal(read().tracks, undefined, 'a zero count must not finish before opening the folder');
  const pendingPage = Promise.withResolvers();
  delayedResponse = pendingPage.promise;
  const reading = window.fetch(videos + folderId);
  now += 4000;
  assert.equal(read().tracks, undefined, 'a dispatched request can outlast the empty folder grace period');
  pendingPage.resolve(new Response(`{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${id}}]}`));
  await reading;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video]);
  assert.equal(clicked, 2);
  await startCollection(0, '');
  assert.equal(progress(), 2, 'a folder with no reported count still requires a video read');
  assert.equal(clicked, 3);
  await startCollection();
  assert.equal(progress(), 2, 'reading the directory and selecting the folder both count as progress');
  assert.equal(clicked, 4);
  await fetch('/aweme/v1/web/collects/video/list/', '{"status_code":0,"has_more":0,"aweme_list":[]}');
  await fetch(videos + '7345613456789012346', '{"status_code":0,"has_more":0,"aweme_list":[]}');
  await fetch(videos + folderId + '&cursor=99', '{"status_code":0,"has_more":0,"aweme_list":[]}');
  await fetch(videos + folderId + '&max_cursor=' + id, '{"status_code":0,"has_more":0,"max_cursor":' + id +
    ',"aweme_list":[{"aweme_id":' + secondId + '}]}');
  assert.equal(progress(), 2, 'unrelated and out-of-order pages do not reset the timeout');
  await fetch(videos + folderId, '{"status_code":0,"has_more":1,"cursor":' + id +
    ',"aweme_list":[{"aweme_id":' + id + ',"desc":"曲目一"}]}');
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  assert.equal(read().unavailable, 0);
  await startCollection();
  await fetch(videos + folderId + '&cursor=' + id, '{"status_code":0,"has_more":0,"aweme_list":[]}');
  await fetch(videos + folderId, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}},{"aweme_id":${secondId}}]}`);
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  await startCollection();
  await fetch(videos + folderId, '{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":' + secondId + '}]}');
  assert.equal(read().error, undefined);
  assert.deepEqual(Array.from(read().tracks, item => item.url), [origin + '/video/' + secondId]);
  assert.equal(read().unavailable, 0);
  for (const [rows, expected] of [[[], /未完整读取/], [[{ aweme_id: id }], /分页没有新内容/], [[null], null]]) {
    await startCollection();
    assert.equal(progress(), 2);
    await fetch(videos + folderId, JSON.stringify({ status_code: 0, has_more: 1, cursor: id, aweme_list: [{ aweme_id: id }] }));
    assert.equal(progress(), 3, 'a successfully consumed page resets the timeout');
    await fetch(videos + folderId + '&cursor=' + id, JSON.stringify({ status_code: 0, has_more: 0, aweme_list: rows }));
    const result = read();
    if (expected) assert.match(result.error, expected);
    else {
      assert.deepEqual(Array.from(result.tracks, item => item.url), [video]);
      assert.equal(result.unavailable, 1);
    }
  }
  sameName = true;
  await startCollection();
  assert.equal(progress(), 2);
  assert.equal(otherClicked, 1);
  await fetch(videos + otherFolderId, '{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":"7321000000000000099"}]}');
  assert.equal(progress(), 2);
  assert.equal(read().nextCandidate, true);
  assert.equal(window.kilikiliReadCollection(1), null, 'polling an old document cannot skip a candidate');
  await startCollection(1);
  assert.equal(progress(), 2);
  await fetch(videos + folderId, JSON.stringify({ status_code: 0, has_more: 0, aweme_list: [{ aweme_id: id }, { aweme_id: secondId }] }));
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  const allId = 'favorites-aaaaaaaaaaaaaaaaaaaaaaaa';
  const allPath = '/aweme/v1/web/aweme/listcollection/';
  await startCollection(0, '', allId);
  await fetch(allPath, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}}]}`);
  assert.equal(typeof progress(), 'number');
  await fetch(allPath + '?cursor=' + id, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${secondId}}]}`);
  assert.equal(read().id, allId);
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  await startCollection(0, '', allId);
  await fetch(allPath, '{"status_code":0,"has_more":0,"aweme_list":[]}');
  assert.deepEqual(Array.from(read().tracks), [], 'an empty first page can represent an empty collection');
  await startCollection(0, '', allId);
  await fetch(allPath, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}}]}`);
  await fetch(allPath + '?cursor=' + id, '{"status_code":0,"has_more":0,"aweme_list":[]}');
  assert.match(read().error, /未完整读取/);
  assert.equal(read().tracks, undefined);
  await startCollection(0, '', allId);
  await fetch(allPath, '', 429);
  assert.match(read().requestError, /请求过于频繁/);
  assert.equal(read().tracks, undefined, 'a rate-limited result must never be returned as an empty collection');
  await fetch(allPath, '{"status_code":8}');
  assert.match(read().requestError, /请求过于频繁/, 'a failed retry keeps the pending rate limit');
  await fetch(allPath, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}}]}`);
  await fetch(allPath, '', 429);
  assert.equal(read().requestError, '', 'the previous cursor has already recovered');
  await fetch(allPath + '?cursor=' + id, '', 429);
  assert.match(read().requestError, /请求过于频繁/, 'the current cursor is waiting for its retry');
  await fetch(allPath + '?cursor=' + id, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${secondId}}]}`);
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  for (const [status, error] of [[429, /请求过于频繁/], [503, /服务暂不可用/], [401, /抖音登录已失效/]]) {
    await startCollection(0, '', allId);
    await fetch(allPath + '?cursor=99', '', 401);
    await fetch(allPath + '?cursor=' + id, '', status);
    assert.equal(read().requestError, '', 'a later response cannot affect the first page');
    assert.equal(read().error, undefined);
    await fetch(allPath, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}}]}`);
    assert.match(status === 401 ? read().error : read().requestError, error);
    assert.equal(read().tracks, undefined, 'a failed page cannot complete a partial collection');
    if (status === 401) continue;
    await fetch(allPath + '?cursor=' + id, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${secondId}}]}`);
    assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  }
  await startCollection(0, '', allId);
  await fetch(allPath, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}}]}`);
  await fetch(allPath + '?cursor=' + id, '', 503);
  assert.match(read().requestError, /服务暂不可用/);
  assert.equal(read().tracks, undefined, 'an unavailable page must not publish an incomplete collection');
  await fetch(allPath + '?cursor=' + id, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${secondId}}]}`);
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
  await startCollection(0, '', allId);
  await fetch(allPath, `{"status_code":0,"has_more":1,"cursor":${id},"aweme_list":[{"aweme_id":${id}}]}`);
  await fetch(allPath, '', 401);
  assert.equal(read().error, undefined, 'the page before the current cursor has already been read');
  await fetch(allPath + '?cursor=' + id, '', 401);
  assert.match(read().error, /抖音登录已失效.*重新登录/);
  assert.equal(read().tracks, undefined);
  await startCollection(0, '', allId);
  await fetch(allPath, '{"status_code":8,"status_msg":"用户未登录"}');
  assert.match(read().error, /抖音登录已失效.*重新登录/);
  assert.equal(read().tracks, undefined);
  sameName = true;
  await startCollection(0, ',"collects_total":0');
  assert.equal(read().tracks, undefined);
  await fetch(videos + otherFolderId, `{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${secondId}}]}`);
  assert.equal(read().tracks, undefined);
  assert.equal(read().nextCandidate, true);
  await startCollection(1, ',"collects_total":0');
  assert.equal(read().tracks, undefined);
  now += 3_000;
  assert.equal(read().nextCandidate, true);
  await startCollection(2, ',"collects_total":0');
  assert.equal(read().id, folderId);
  assert.equal(read().tracks.length, 0);
  await startCollection(2, '');
  assert.match(read().error, /无法确认所选抖音收藏夹/);
  otherCount = 0;
  await startCollection();
  assert.equal(read().nextCandidate, undefined);
  now += 3_000;
  assert.equal(read().nextCandidate, true);
  await startCollection(1);
  assert.equal(read().tracks, undefined);
  const targetResponse = Promise.withResolvers();
  delayedResponse = targetResponse.promise;
  const fetchingTarget = window.fetch(videos + folderId);
  now += 3_000;
  assert.equal(read().nextCandidate, undefined, 'wait for the requested folder instead of skipping a dispatched request');
  targetResponse.resolve(new Response(`{"status_code":0,"has_more":0,"aweme_list":[{"aweme_id":${id}},{"aweme_id":${secondId}}]}`));
  await fetchingTarget;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Array.from(read().tracks, item => item.url), [video, origin + '/video/' + secondId]);
});

test('official embed playback preserves the public video identity and limits offline copies to the media CDN', () => {
  assert.equal(douyinPlayerVideo(douyinPlayerUrl(video)), video);
  assert.equal(douyinPlayerUrl(short), '');
  assert.equal(douyinPlayerVideo(`https://open.douyin.com.example/player/video?vid=${id}`), '');
  assert.equal(douyinPlayerVideo(`https://open.douyin.com/other?vid=${id}`), '');
  assert.equal(douyinMediaUrl('https://v26-web.douyinvod.com/video/test'), 'https://v26-web.douyinvod.com/video/test');
  assert.equal(douyinMediaUrl('https://v26-web.douyinvod.com.example/video/test'), '');
  assert.equal(douyinMediaUrl('https://evil@v26-web.douyinvod.com/video/test'), '');
});

test('official Douyin links, share text and search modals resolve to one video identity', () => {
  for (const link of [video + '?from=share', `https://www.iesdouyin.com/share/video/${id}/`,
    `复制打开抖音，看看这个视频 ${video} @好友`, `https://www.douyin.com/search/music?modal_id=${id}`,
    `https://www.douyin.com/jingxuan?modal_id=${id}`]) {
    assert.equal(canonicalDouyinUrl(link), video);
    assert.equal(normalizeTrack({ url: link }).url, video);
  }
  for (const link of [short, 'https://www.douyin.com/user/123', 'https://www.douyin.com.evil.test/video/' + id,
    'https://evil@www.douyin.com/video/' + id, 'http://www.douyin.com/video/' + id]) assert.equal(canonicalDouyinUrl(link), '');
  assert.equal(douyinSourceUrl('一首歌'), 'https://www.douyin.com/search/%E4%B8%80%E9%A6%96%E6%AD%8C?type=video');
});

test('short-link resolution follows trusted redirects and never requests a foreign host', async () => {
  const urls = [];
  assert.equal(await resolveDouyinVideo(`分享 ${short}`, async (url, options) => {
    urls.push(url);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    return new Response(null, { status: 302, headers: { location: video + '?from=share' } });
  }), video);
  assert.deepEqual(urls, [short]);
  await assert.rejects(() => resolveDouyinVideo(short, async url => {
    assert.equal(url, short);
    return new Response(null, { status: 302, headers: { location: 'https://www.douyin.com.evil.test/video/' + id } });
  }), /未能识别/);
  assert.equal(isDouyinUrl('https://www.douyin.com:8080'), false);
});

test('mixed playlists and paused Douyin playback round-trip through a backwards-compatible sync file', () => {
  const library = emptyLibrary();
  const bili = normalizeTrack({ url: 'BV1xx411c7mD' });
  const track = normalizeTrack({ url: video, title: 'Example' });
  library.playlists[0].tracks = [bili, track];
  let document = captureLibraryEdits(emptySyncDocument(device), null, library);
  const state = portablePlayback({ playback: { track, time: 17 }, playMode: 'loop', rate: 1.25 });
  document = capturePlaybackSession(document, null, state, Date.now(), true);
  const wire = wireSyncDocument(document);
  assert.ok(wire.records.some(record => record.key.includes(bili.url)));
  assert.ok(wire.records.every(record => !record.key.includes(video)));
  assert.equal(wire.playbackSession, undefined);
  assert.ok(wire.douyin.records.length);
  const checked = checkedSyncDocument(wire);
  assert.deepEqual(checked.playbackSession.state, state);
  assert.deepEqual(materializeLibrary(checked, emptyLibrary()), library);
  assert.deepEqual(wireSyncDocument(wire), wire);
});
