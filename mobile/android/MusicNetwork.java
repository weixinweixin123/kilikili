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
    private static final String USER_AGENT = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    private static final int MAX_JSON = 4 * 1024 * 1024;
    private static final long STREAM_TTL = 3 * 60 * 1000L;
    private final Map<String, Stream> streams = new ConcurrentHashMap<>();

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
                case "/api/bilibili/search":
                    return json(BILI_API + "/x/web-interface/search/type?search_type=video&page=1&keyword=" + keyword(path), BILI_HOME);
                case "/api/bilibili/detail":
                    return json(BILI_API + "/x/web-interface/view?" + videoQuery(path), BILI_HOME);
                case "/media/netease":
                    return media(NETEASE + "/song/media/outer/url?id=" + songId(path), false, headers);
                case "/media/bilibili":
                    return playBilibili(path, headers);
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
        HttpURLConnection connection = open(url, referer);
        connection.setRequestProperty("Accept", "application/json");
        try {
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
                WebResourceResponse response = media(source, true, headers);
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
        try { sources.add(safeMedia(url, true)); }
        catch (IOException ignored) { /* Skip URLs outside Bilibili's media domains. */ }
    }

    private static String safeMedia(String value, boolean bili) throws IOException {
        try {
            URI url = new URI(value);
            String host = url.getHost();
            boolean known = host != null && (bili
                ? host.endsWith(".bilivideo.com") || host.endsWith(".bilivideo.cn")
                : host.endsWith(".music.126.net") || host.endsWith(".music.163.com") || "music.163.com".equals(host));
            if (!known || url.getPort() != -1 || url.getUserInfo() != null
                || !("https".equals(url.getScheme()) || "http".equals(url.getScheme()))) throw new IOException();
            return "https" + value.substring(value.indexOf(':'));
        } catch (URISyntaxException error) { throw new IOException(error); }
    }

    private static WebResourceResponse media(String url, boolean bili, Map<String, String> headers) throws IOException {
        String range = "";
        for (Map.Entry<String, String> header : headers.entrySet()) {
            if ("Range".equalsIgnoreCase(header.getKey())) range = header.getValue();
        }
        if (!range.isEmpty() && !range.matches("bytes=(?:[0-9]+-[0-9]*|-[0-9]+)")) return failure(416, "Range Not Satisfiable");
        for (int redirects = 0; redirects < 5; redirects++) {
            HttpURLConnection connection = open(safeMedia(url, bili), bili ? BILI_HOME : NETEASE + "/");
            connection.setRequestProperty("Accept-Encoding", "identity");
            if (!range.isEmpty()) connection.setRequestProperty("Range", range);
            boolean streaming = false;
            try {
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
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
                if (!mime.startsWith("audio/")) mime = bili ? "audio/mp4" : "audio/mpeg";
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
