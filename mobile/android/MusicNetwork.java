package local.shengban.kilikili;

import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

final class MusicNetwork {
    private static final String BILI_API = "https://api.bilibili.com";
    private static final String BILI_HOME = "https://www.bilibili.com/";
    private static final String NETEASE = "https://music.163.com";
    private static final String QQ_HOME = "https://y.qq.com/";
    private static final String QQ_API = "https://c.y.qq.com";
    private static final String QQ_SERVICE = "https://u.y.qq.com/cgi-bin/musicu.fcg";
    private static final String USER_AGENT = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    private static final int MAX_JSON = 4 * 1024 * 1024;
    private static final long STREAM_TTL = 3 * 60 * 1000L;
    private final Map<String, Stream> streams = new ConcurrentHashMap<>();
    private final Map<String, Stream> douyinStreams = new ConcurrentHashMap<>();

    WebResourceResponse respond(Uri path, Map<String, String> headers) {
        try {
            switch (path.getPath()) {
                case "/api/netease/search":
                    return json(NETEASE + "/api/search/get/?type=1&limit=25&s=" + keyword(path), NETEASE + "/");
                case "/api/netease/detail":
                    String ids = path.getQueryParameter("ids");
                    if (ids == null || !ids.matches("\\[[1-9][0-9]{0,16}\\]")) throw new IllegalArgumentException();
                    return json(NETEASE + "/api/song/detail/?ids=" + Uri.encode(ids), NETEASE + "/");
                case "/api/netease/lyric":
                    return json(NETEASE + "/api/song/lyric?id=" + songId(path) + "&lv=1&tv=1&rv=1", NETEASE + "/");
                case "/api/netease/playlist":
                    return json(NETEASE + "/api/v6/playlist/detail?id=" + songId(path) + "&n=0&s=0", NETEASE + "/");
                case "/api/netease/batch-detail":
                    String songIds = path.getQueryParameter("ids");
                    if (songIds == null || songIds.length() > 1800 || !songIds.matches("[1-9][0-9]{0,16}(,[1-9][0-9]{0,16}){0,99}")) throw new IllegalArgumentException();
                    JSONArray songs = new JSONArray();
                    for (String song : songIds.split(",")) songs.put(new JSONObject().put("id", Long.parseLong(song)));
                    return json(NETEASE + "/api/v3/song/detail?c=" + Uri.encode(songs.toString()), NETEASE + "/");
                case "/api/qqmusic/search":
                    return json(QQ_API + "/soso/fcgi-bin/client_search_cp?format=json&n=30&p=" + qqPage(path) + "&w=" + keyword(path), QQ_HOME);
                case "/api/qqmusic/detail":
                    return json(QQ_API + "/v8/fcg-bin/fcg_play_single_song.fcg?format=json&songmid=" + qqSong(path), QQ_HOME);
                case "/api/qqmusic/lyric":
                    return json(QQ_API + "/lyric/fcgi-bin/fcg_query_lyric_new.fcg?format=json&nobase64=1&songmid=" + qqSong(path), QQ_HOME);
                case "/api/qqmusic/playlist":
                    return qqPlaylist(path, false);
                case "/api/qqmusic/playlist-page":
                    return qqPlaylist(path, true);
                case "/api/qqmusic/account":
                    return qqResponse(new JSONObject().put("code", 0).put("accountId", QQMusicSession.current().id));
                case "/api/qqmusic/account-directory":
                    return qqDirectory(path);
                case "/api/qqmusic/account-playlist":
                    return qqPlaylist(path, true);
                case "/api/qqmusic/resolve":
                    String qqLink = resolveQQShare(path.getQueryParameter("host"), path.getQueryParameter("code"));
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(qqLink.getBytes(StandardCharsets.UTF_8)));
                case "/api/bilibili/search":
                    return json(BILI_API + "/x/web-interface/search/type?search_type=video&page=1&keyword=" + keyword(path), BILI_HOME);
                case "/api/bilibili/detail":
                    return json(BILI_API + "/x/web-interface/view?" + videoQuery(path), BILI_HOME);
                case "/api/bilibili/collection":
                    String page = path.getQueryParameter("page");
                    if (page == null || !page.matches("[1-9][0-9]{0,2}") || Integer.parseInt(page) > 500) throw new IllegalArgumentException();
                    return json(BILI_API + "/x/v3/fav/resource/list?media_id=" + songId(path) + "&pn=" + page + "&ps=20&order=mtime&type=0&platform=web", BILI_HOME);
                case "/api/douyin/resolve":
                    byte[] link = resolveDouyinLink(path.getQueryParameter("url")).getBytes(StandardCharsets.UTF_8);
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(link));
                case "/media/netease":
                    return media(NETEASE + "/song/media/outer/url?id=" + songId(path), "netease", headers);
                case "/media/qqmusic":
                    return playQQMusic(qqSong(path), headers);
                case "/media/bilibili":
                    return playBilibili(path, headers);
                case "/media/douyin":
                    return playDouyin(path, headers);
                default: return failure(404, "Not Found");
            }
        } catch (HttpStatus error) {
            Log.w("KilikiliMedia", path.getPath() + " HTTP " + error.status);
            return failure(error.status, "Upstream Error");
        } catch (IllegalArgumentException error) {
            return failure(400, "Bad Request");
        } catch (IOException | JSONException error) {
            Log.w("KilikiliMedia", path.getPath() + " " + error.getClass().getSimpleName());
            return failure(502, "Bad Gateway");
        }
    }

    private static String resolveDouyinLink(String input) throws IOException {
        if (input == null || input.length() > 2000) throw new IllegalArgumentException();
        URI link;
        try { link = new URI(input); }
        catch (URISyntaxException error) { throw new IllegalArgumentException(error); }
        for (int redirects = 0; redirects < 5; redirects++) {
            String host = link.getHost();
            if (!"https".equals(link.getScheme()) || link.getUserInfo() != null || link.getPort() != -1) break;
            if ("www.douyin.com".equals(host) || "www.iesdouyin.com".equals(host)
                || "m.douyin.com".equals(host) || "douyin.com".equals(host)) {
                java.util.regex.Matcher id = java.util.regex.Pattern.compile("^/(?:share/)?video/([0-9]{10,25})/?$")
                    .matcher(link.getPath());
                if (id.matches()) return "https://www.douyin.com/video/" + id.group(1);
                break;
            }
            if (!"v.douyin.com".equals(host)) break;
            HttpURLConnection connection = open(link.toString(), "https://www.douyin.com/");
            try {
                int status = connection.getResponseCode();
                String next = connection.getHeaderField("Location");
                if (next == null || !(status == 301 || status == 302 || status == 303 || status == 307 || status == 308)) break;
                link = link.resolve(next);
            } finally { connection.disconnect(); }
        }
        throw new IOException("Douyin video link not found");
    }

    private static String keyword(Uri path) {
        String query = path.getQueryParameter(path.getPath().contains("/netease/") ? "s" : "keyword");
        if (query == null || query.trim().isEmpty() || query.length() > 250) throw new IllegalArgumentException();
        return Uri.encode(query.trim());
    }

    private static String songId(Uri path) {
        String id = path.getQueryParameter("id");
        if (id == null || !id.matches("[1-9][0-9]{0,16}")) throw new IllegalArgumentException();
        return id;
    }

    private static String qqSong(Uri path) {
        String id = path.getQueryParameter("id");
        if (id == null || !id.matches("[A-Za-z0-9]{14}")) throw new IllegalArgumentException();
        return id;
    }

    private static int qqPage(Uri path) {
        String page = path.getQueryParameter("page");
        return page != null && page.matches("[1-9][0-9]?|100") ? Integer.parseInt(page) : 1;
    }

    private static boolean readableQQDirectory(int id) {
        return (id > 0 && id < 200) || id == 201;
    }

    private static WebResourceResponse qqPlaylist(Uri path, boolean paginated) throws IOException, JSONException {
        String id = path.getQueryParameter("id");
        if (id == null || !id.matches("[1-9][0-9]{0,17}")) throw new IllegalArgumentException();
        JSONObject document;
        JSONObject playlist;
        String idField;
        if (paginated) {
            boolean authenticated = "/api/qqmusic/account-playlist".equals(path.getPath());
            QQMusicSession session = authenticated ? QQMusicSession.require(path.getQueryParameter("account")) : null;
            String directory = authenticated ? path.getQueryParameter("dir") : null;
            if (directory != null && (!directory.matches("[1-9][0-9]{0,2}") || !readableQQDirectory(Integer.parseInt(directory)))) throw new IllegalArgumentException();
            String offset = path.getQueryParameter("offset");
            if (offset == null || !offset.matches("0|[1-9][0-9]{0,3}")) throw new IllegalArgumentException();
            JSONObject params = new JSONObject().put("disstid", Long.parseLong(id)).put("song_begin", Integer.parseInt(offset))
                .put("song_num", 100).put("enc_host_uin", "").put("tag", 1).put("userinfo", 1).put("orderlist", 1).put("onlysonglist", 0);
            if (directory != null) {
                params.remove("disstid");
                params.remove("enc_host_uin");
                params.put("dirid", Integer.parseInt(directory)).put("optype", 3);
            }
            JSONObject service = new JSONObject().put("module", "music.srfDissInfo.aiDissInfo")
                .put("method", "uniform_get_Dissinfo").put("param", params);
            JSONObject comm = new JSONObject().put("ct", 24).put("cv", 0);
            if (session != null) comm.put("uin", session.id);
            JSONObject body = new JSONObject().put("comm", comm).put("list", service);
            String url = QQ_SERVICE + "?format=json&data=" + Uri.encode(body.toString());
            document = new JSONObject(new String(readJson(url, QQ_HOME, session), StandardCharsets.UTF_8));
            JSONObject result = document.optJSONObject("list");
            JSONObject data = result == null ? null : result.optJSONObject("data");
            playlist = data == null ? null : data.optJSONObject("dirinfo");
            if (session != null) session.verify();
            if (session != null && (document.optInt("code", -1) == 1000 ||
                result != null && result.optInt("code", -1) == 1000)) return failure(401, "Sign In Required");
            if (directory != null && (playlist == null || !directory.equals(playlist.optString("dirid")))) {
                if (document.optInt("code", -1) == 0 && result != null && result.optInt("code", -1) == 0) {
                    return qqResponse(new JSONObject().put("code", 0));
                }
                throw new IOException();
            }
            idField = "id";
        } else {
            String url = QQ_API + "/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&format=json&disstid=" + id;
            document = new JSONObject(new String(readJson(url, QQ_HOME), StandardCharsets.UTF_8));
            JSONArray lists = document.optJSONArray("cdlist");
            playlist = lists == null ? null : lists.optJSONObject(0);
            idField = "disstid";
        }
        // Keep 18-digit playlist identifiers exact when the web renderer parses JSON.
        if (playlist != null && playlist.has(idField)) playlist.put(idField, playlist.optString(idField));
        return qqResponse(document);
    }

    private static WebResourceResponse qqDirectory(Uri path) throws IOException, JSONException {
        QQMusicSession session = QQMusicSession.require(path.getQueryParameter("account"));
        String kind = path.getQueryParameter("kind");
        boolean created = "created".equals(kind);
        if (!created && !"collected".equals(kind)) throw new IllegalArgumentException();
        int size = created ? 100 : 50;
        String offset = path.getQueryParameter("offset");
        if (offset == null || !offset.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(offset) % size != 0) throw new IllegalArgumentException();
        int start = Integer.parseInt(offset);
        String url = created ? QQ_API + "/rsc/fcgi-bin/fcg_user_created_diss?hostuin=" + session.id + "&loginUin=" + session.id
            + "&hostUin=0&platform=yqq.json&needNewCode=0" : QQ_API + "/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?ct=20&cid=205360956&userid="
            + session.id + "&reqtype=3";
        url += "&format=json&sin=" + start + (created ? "&size=" + size : "&ein=" + (start + size));
        JSONObject result = new JSONObject(new String(readJson(url, QQ_HOME, session), StandardCharsets.UTF_8));
        session.verify();
        if (result.optInt("code", -1) == 1000) return failure(401, "Sign In Required");
        JSONObject data = result.getJSONObject("data");
        Object total = data.opt(created ? "total" : "totaldiss");
        if (created && (total == null || total == JSONObject.NULL)) total = data.opt("totoal");
        if (total == JSONObject.NULL) total = null;
        JSONArray rows = data.optJSONArray(created ? "disslist" : "cdlist");
        if (result.optInt("code", -1) != 0 || (rows == null && !"0".equals(String.valueOf(total)))
                || (rows != null && rows.length() > size)) throw new IOException();
        JSONArray items = new JSONArray();
        for (int index = 0; rows != null && index < rows.length(); index++) {
            JSONObject row = rows.getJSONObject(index);
            String id = row.optString("tid", row.optString("dissid", row.optString("disstid", "")));
            int dir = created ? row.optInt("dirid") : 0;
            if (!id.matches("[1-9][0-9]{0,17}")) {
                if (dir == 205 || dir == 206) items.put(JSONObject.NULL);
                continue;
            }
            String name = row.optString("diss_name", row.optString("dissname", row.optString("title", "QQ 音乐歌单")));
            String cover = row.optString("imgurl", row.optString("logo", row.optString("pic", row.optString("diss_cover"))));
            int count = row.optInt("song_cnt", row.optInt("songnum", -1));
            JSONObject item = new JSONObject().put("id", id).put("name", name)
                .put("dir", readableQQDirectory(dir) ? dir : 0).put("cover", cover);
            if (count >= 0) item.put("count", count);
            items.put(item);
        }
        int received = rows == null ? 0 : rows.length();
        return qqResponse(new JSONObject().put("code", 0).put("accountId", session.id).put("items", items)
            .put("received", received).put("total", total));
    }

    private static WebResourceResponse qqResponse(JSONObject document) {
        return new WebResourceResponse("application/json", "UTF-8", 200, "OK",
            Collections.singletonMap("Cache-Control", "no-store"),
            new ByteArrayInputStream(document.toString().getBytes(StandardCharsets.UTF_8)));
    }

    private static boolean qqShortHost(String host) {
        return "c.y.qq.com".equals(host) || "c6.y.qq.com".equals(host);
    }

    private static String resolveQQShare(String initialHost, String code) throws IOException {
        if (!qqShortHost(initialHost) || code == null || !code.matches("[A-Za-z0-9_-]{2,40}")) throw new IllegalArgumentException();
        URI link = URI.create("https://" + initialHost + "/base/fcgi-bin/u?__=" + code);
        for (int redirects = 0; redirects < 5; redirects++) {
            HttpURLConnection connection = open(link.toString(), QQ_HOME);
            try {
                int status = connection.getResponseCode();
                String location = connection.getHeaderField("Location");
                if (!isRedirect(status) || location == null) break;
                link = link.resolve(location);
                String host = link.getHost();
                if (!"https".equals(link.getScheme()) || link.getUserInfo() != null || link.getPort() != -1) break;
                if ("y.qq.com".equals(host) || "i.y.qq.com".equals(host)) return link.toString();
                if (!qqShortHost(host)) break;
                if (!"/base/fcgi-bin/u".equals(link.getPath())) return link.toString();
            } finally { connection.disconnect(); }
        }
        throw new IOException("QQ Music share link not found");
    }

    private WebResourceResponse playQQMusic(String id, Map<String, String> headers) throws IOException, JSONException {
        QQMusicSession session = QQMusicSession.current();
        String key = "qqmusic:" + session.id + ":" + id;
        long now = android.os.SystemClock.elapsedRealtime();
        Stream stream = streams.get(key);
        if (stream == null || now - stream.resolved >= STREAM_TTL) {
            List<String> sources = qqAudioSources(id, session);
            if (sources.isEmpty()) return failure(403, "Unavailable");
            stream = new Stream(sources, now);
            if (streams.size() >= 32) streams.clear();
            streams.put(key, stream);
        }
        for (String source : stream.sources()) {
            try {
                WebResourceResponse response = media(source, "qqmusic", headers);
                int status = response.getStatusCode();
                if (status == 200 || status == 206 || status == 416) {
                    if (status != 416) stream.lastPlayed = source;
                    return response;
                }
            } catch (IOException error) {
                Log.w("KilikiliMedia", "QQ Music audio CDN " + error.getClass().getSimpleName());
            }
        }
        streams.remove(key, stream);
        return failure(502, "Bad Gateway");
    }

    private static List<String> qqAudioSources(String id, QQMusicSession session) throws IOException, JSONException {
        boolean signedIn = !session.id.isEmpty();
        String account = signedIn ? session.id : "0";
        JSONObject params = new JSONObject().put("guid", "5194827610").put("songmid", new JSONArray().put(id))
            .put("songtype", new JSONArray().put(0)).put("uin", account).put("loginflag", signedIn ? 1 : 0).put("platform", "20");
        JSONObject query = new JSONObject()
            .put("comm", new JSONObject().put("uin", signedIn ? account : 0).put("format", "json").put("ct", 24).put("cv", 0))
            .put("req", new JSONObject().put("module", "vkey.GetVkeyServer").put("method", "CgiGetVkey").put("param", params));
        byte[] bytes = readJson(QQ_SERVICE + "?data=" + Uri.encode(query.toString()), QQ_HOME, session);
        session.verify();
        JSONObject document = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        JSONObject reply = document.getJSONObject("req");
        if (document.optInt("code", -1) != 0 || reply.optInt("code", -1) != 0) throw new IOException();
        JSONObject data = reply.getJSONObject("data");
        JSONArray tracks = data.optJSONArray("midurlinfo");
        JSONArray cdns = data.optJSONArray("sip");
        Set<String> urls = new LinkedHashSet<>();
        for (int index = 0; tracks != null && index < tracks.length(); index++) {
            JSONObject track = tracks.getJSONObject(index);
            if (!id.equals(track.optString("songmid"))) continue;
            String media = track.optString("purl");
            if (!media.matches("(?i)(?:C[0-9]{3}[A-Za-z0-9]+\\.m4a|M[0-9]{3}[A-Za-z0-9]+\\.mp3)(?:\\?[^\\s#]*)?")) break;
            for (int cdn = 0; cdns != null && cdn < cdns.length() && cdn < 8; cdn++) {
                try {
                    URI base = URI.create(safeMedia(cdns.getString(cdn), "qqmusic"));
                    urls.add(safeMedia(base.resolve(media).toString(), "qqmusic"));
                } catch (IOException | IllegalArgumentException ignored) { /* Skip unsupported media hosts. */ }
            }
            break;
        }
        return new ArrayList<>(urls);
    }

    private static String videoQuery(Uri path) {
        String bvid = path.getQueryParameter("bvid");
        String aid = path.getQueryParameter("aid");
        if (bvid != null && bvid.matches("BV[A-Za-z0-9]{10}")) return "bvid=" + bvid;
        if (aid != null && aid.matches("[0-9]{1,18}")) return "aid=" + aid;
        throw new IllegalArgumentException();
    }

    private static HttpURLConnection open(String url, String referer) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) URI.create(url).toURL().openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(15_000);
        connection.setRequestProperty("Referer", referer);
        connection.setRequestProperty("User-Agent", USER_AGENT);
        return connection;
    }

    private static byte[] readJson(String url, String referer) throws IOException {
        return readJson(url, referer, null);
    }

    private static byte[] readJson(String url, String referer, QQMusicSession session) throws IOException {
        HttpURLConnection connection = open(url, referer);
        try {
            if (session != null) session.authenticate(connection);
            connection.setRequestProperty("Accept", "application/json");
            int status = connection.getResponseCode();
            if (status != 200) throw new HttpStatus(status >= 400 ? status : 502);
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (output.size() + count > MAX_JSON) throw new IOException();
                    output.write(buffer, 0, count);
                }
                return output.toByteArray();
            }
        } finally { connection.disconnect(); }
    }

    private static WebResourceResponse json(String url, String referer) throws IOException {
        return new WebResourceResponse("application/json", "UTF-8", 200, "OK",
            Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(readJson(url, referer)));
    }

    private static JSONObject biliData(String endpoint) throws IOException, JSONException {
        JSONObject document = new JSONObject(new String(readJson(BILI_API + endpoint, BILI_HOME), StandardCharsets.UTF_8));
        if (document.optInt("code", -1) != 0) throw new IOException();
        return document.getJSONObject("data");
    }

    private WebResourceResponse playBilibili(Uri input, Map<String, String> headers) throws JSONException, IOException {
        Stream stream = bilibiliAudio(input);
        for (String source : stream.sources()) {
            try {
                WebResourceResponse response = media(source, "bilibili", headers);
                int status = response.getStatusCode();
                if (status == 200 || status == 206 || status == 416) {
                    if (status != 416) stream.lastPlayed = source;
                    return response;
                }
                Log.w("KilikiliMedia", "Bilibili audio CDN HTTP " + status);
            } catch (IOException error) {
                Log.w("KilikiliMedia", "Bilibili audio CDN " + error.getClass().getSimpleName());
            }
        }
        streams.values().remove(stream);
        return failure(502, "Bad Gateway");
    }

    private Stream bilibiliAudio(Uri input) throws JSONException, IOException {
        String identity = videoQuery(input);
        String pageNumber = input.getQueryParameter("p");
        if (pageNumber == null || !pageNumber.matches("[1-9][0-9]{0,4}")) throw new IllegalArgumentException();
        int page = Integer.parseInt(pageNumber);
        if (page > 10000) throw new IllegalArgumentException();
        String key = identity + ":" + page;
        long now = android.os.SystemClock.elapsedRealtime();
        Stream saved = streams.get(key);
        if (saved != null && now - saved.resolved < STREAM_TTL) return saved;

        JSONObject video = biliData("/x/web-interface/view?" + identity);
        if (identity.startsWith("bvid=") ? !identity.substring(5).equals(video.optString("bvid"))
            : !identity.substring(4).equals(video.optString("aid"))) throw new IOException();
        JSONArray pages = video.getJSONArray("pages");
        long cid = 0;
        for (int index = 0; index < pages.length(); index++) {
            JSONObject candidate = pages.getJSONObject(index);
            if (candidate.optInt("page") == page) {
                cid = candidate.optLong("cid");
                break;
            }
        }
        long aid = video.optLong("aid");
        if (cid <= 0 || aid <= 0) throw new IOException();
        JSONObject playback = biliData("/x/player/playurl?fnval=16&fnver=0&avid=" + aid + "&cid=" + cid);
        if (playback.optBoolean("is_preview") || playback.optInt("is_preview") > 0
            || playback.optBoolean("is_drm") || playback.optInt("is_drm") > 0 || playback.optInt("drm_tech_type") > 0) throw new IOException();
        JSONArray audio = playback.getJSONObject("dash").getJSONArray("audio");
        List<JSONObject> formats = new ArrayList<>();
        for (int index = 0; index < audio.length(); index++) {
            JSONObject candidate = audio.getJSONObject(index);
            if ("audio/mp4".equalsIgnoreCase(candidate.optString("mimeType", candidate.optString("mime_type")))
                && candidate.optString("codecs").startsWith("mp4a.")) formats.add(candidate);
        }
        formats.sort(Comparator.comparingLong((JSONObject format) -> format.optLong("bandwidth")).reversed());
        Set<String> sources = new LinkedHashSet<>();
        for (JSONObject format : formats) {
            addBilibiliSource(sources, format.optString("baseUrl", format.optString("base_url")));
            JSONArray alternatives = format.optJSONArray("backupUrl");
            if (alternatives == null) alternatives = format.optJSONArray("backup_url");
            for (int index = 0; alternatives != null && index < alternatives.length() && index < 4; index++) {
                addBilibiliSource(sources, alternatives.optString(index));
            }
        }
        if (sources.isEmpty()) throw new IOException();
        Stream resolved = new Stream(new ArrayList<>(sources), now);
        if (streams.size() >= 32) streams.clear();
        streams.put(key, resolved);
        return resolved;
    }

    private static void addBilibiliSource(Set<String> sources, String url) {
        try { sources.add(safeMedia(url, "bilibili")); }
        catch (IOException ignored) { /* Skip URLs outside Bilibili's media domains. */ }
    }

    boolean useDouyinStream(String id, String source) {
        try {
            String url = safeMedia(source, "douyin");
            if (douyinStreams.size() >= 16) douyinStreams.clear();
            douyinStreams.put(id, new Stream(Collections.singletonList(url), android.os.SystemClock.elapsedRealtime()));
            return true;
        } catch (IOException error) { return false; }
    }

    boolean hasFreshDouyinStream(String id) {
        Stream stream = douyinStreams.get(id);
        return stream != null && android.os.SystemClock.elapsedRealtime() - stream.resolved < STREAM_TTL;
    }

    private WebResourceResponse playDouyin(Uri input, Map<String, String> headers) throws IOException {
        String id = input.getQueryParameter("id");
        Stream stream = id == null ? null : douyinStreams.get(id);
        if (stream == null) return failure(404, "Not Found");
        try {
            WebResourceResponse response = media(stream.urls.get(0), "douyin", headers);
            int status = response.getStatusCode();
            if (status != 200 && status != 206 && status != 416) douyinStreams.remove(id, stream);
            return response;
        } catch (IOException error) {
            douyinStreams.remove(id, stream);
            throw error;
        }
    }

    private static String safeMedia(String value, String provider) throws IOException {
        try {
            URI url = new URI(value);
            String host = url.getHost();
            boolean known = host != null && ("bilibili".equals(provider)
                ? host.endsWith(".bilivideo.com") || host.endsWith(".bilivideo.cn")
                : "douyin".equals(provider) ? host.endsWith(".douyinvod.com")
                : "qqmusic".equals(provider) ? "aqqmusic.tc.qq.com".equals(host) ||
                    host.endsWith(".stream.qqmusic.qq.com") || host.endsWith(".music.tc.qq.com")
                : host.endsWith(".music.126.net") || host.endsWith(".music.163.com") || "music.163.com".equals(host));
            if (!known || url.getPort() != -1 || url.getUserInfo() != null
                || !("https".equals(url.getScheme()) || "http".equals(url.getScheme()))) throw new IOException();
            return "https" + value.substring(value.indexOf(':'));
        } catch (URISyntaxException error) { throw new IOException(error); }
    }

    private static boolean isRedirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    private static WebResourceResponse media(String url, String provider, Map<String, String> headers) throws IOException {
        String range = "";
        for (Map.Entry<String, String> header : headers.entrySet()) {
            if ("Range".equalsIgnoreCase(header.getKey())) range = header.getValue();
        }
        if (!range.isEmpty() && !range.matches("bytes=(?:[0-9]+-[0-9]*|-[0-9]+)")) return failure(416, "Range Not Satisfiable");
        for (int redirects = 0; redirects < 5; redirects++) {
            String referer = "bilibili".equals(provider) ? BILI_HOME
                : "douyin".equals(provider) ? DouyinPlayer.ORIGIN + "/"
                : "qqmusic".equals(provider) ? QQ_HOME : NETEASE + "/";
            HttpURLConnection connection = open(safeMedia(url, provider), referer);
            connection.setRequestProperty("Accept-Encoding", "identity");
            if (!range.isEmpty()) connection.setRequestProperty("Range", range);
            boolean streaming = false;
            try {
                int status = connection.getResponseCode();
                if (isRedirect(status)) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) break;
                    url = URI.create(url).resolve(location).toString();
                    continue;
                }
                if (status != 200 && status != 206) return failure(status >= 400 ? status : 502, "Upstream Error");
                String contentType = connection.getContentType();
                String mime = contentType == null ? "" : contentType.split(";")[0];
                if (!(mime.startsWith("audio/") || "video/mp4".equals(mime) || "application/mp4".equals(mime)
                    || "application/octet-stream".equals(mime))) break;
                if (!mime.startsWith("audio/")) mime = "netease".equals(provider) || URI.create(url).getPath().endsWith(".mp3") ? "audio/mpeg" : "audio/mp4";
                Map<String, String> responseHeaders = new HashMap<>();
                for (String header : new String[] { "Content-Length", "Content-Range", "Accept-Ranges" }) {
                    String value = connection.getHeaderField(header);
                    if (value != null) responseHeaders.put(header, value);
                }
                responseHeaders.put("Cache-Control", "no-store");
                InputStream input = new FilterInputStream(connection.getInputStream()) {
                    @Override public void close() throws IOException {
                        try { super.close(); } finally { connection.disconnect(); }
                    }
                };
                WebResourceResponse response = new WebResourceResponse(mime, null, status,
                    status == 206 ? "Partial Content" : "OK", responseHeaders, input);
                streaming = true;
                return response;
            } finally {
                if (!streaming) connection.disconnect();
            }
        }
        return failure(502, "Bad Gateway");
    }

    static WebResourceResponse failure(int status, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason,
            Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(new byte[0]));
    }

    private static final class HttpStatus extends IOException {
        final int status;
        HttpStatus(int status) { this.status = status; }
    }

    private static final class Stream {
        final List<String> urls;
        final long resolved;
        volatile String lastPlayed = "";
        Stream(List<String> urls, long resolved) { this.urls = urls; this.resolved = resolved; }
        List<String> sources() {
            String previous = lastPlayed;
            if (previous.isEmpty()) return urls;
            List<String> ordered = new ArrayList<>(urls);
            ordered.remove(previous);
            ordered.add(0, previous);
            return ordered;
        }
    }
}
