package local.shengban.kilikili;

import android.app.Activity;
import android.app.Dialog;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class BaiduSync {
    private static final String KEY = "kilikili-baidu-sync";
    private static final int MAX_BYTES = 32 * 1024 * 1024;
    private static final String AUTH_HOST = "openapi.baidu.com";
    private final SharedPreferences preferences;
    private volatile Auth auth;
    private Dialog authorization;

    private static final class Auth {
        final String clientId, appName, token;
        final long expires;
        Auth(String clientId, String appName, String token, long expires) {
            this.clientId = clientId;
            this.appName = appName;
            this.token = token;
            this.expires = expires;
        }
    }

    BaiduSync(Activity activity) {
        preferences = activity.getSharedPreferences(KEY, Activity.MODE_PRIVATE);
        try {
            final String encoded = preferences.getString("auth", "");
            if (!encoded.isEmpty()) {
                final String[] parts = encoded.split("\\.", 2);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
                JSONObject saved = new JSONObject(new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
                auth = new Auth(saved.getString("clientId"), saved.getString("appName"), saved.getString("token"), saved.getLong("expires"));
            }
        } catch (Exception ignored) { auth = null; }
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(KEY, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    String status() {
        Auth value = auth;
        try {
            return value == null ? "{}" : new JSONObject().put("clientId", value.clientId).put("appName", value.appName)
                .put("loggedIn", value.expires > System.currentTimeMillis() + 30000).toString();
        } catch (Exception ignored) { return "{}"; }
    }

    void logout() {
        auth = null;
        preferences.edit().remove("auth").apply();
    }

    void close() { if (authorization != null) authorization.dismiss(); }

    interface Result { void finish(String error); }

    void authorize(Activity activity, String clientId, String appName, Result callback) {
        if (authorization != null || clientId == null || !clientId.matches("[a-zA-Z0-9_-]{8,128}") || appName == null ||
            !appName.matches("[\\p{IsHan}a-zA-Z0-9 _-]{1,12}") || !appName.equals(appName.trim())) {
            callback.finish("请填写百度开放平台的 AppKey 和应用名称");
            return;
        }
        String state = UUID.randomUUID().toString();
        Uri url = Uri.parse("https://" + AUTH_HOST + "/oauth/2.0/authorize").buildUpon()
            .appendQueryParameter("response_type", "token").appendQueryParameter("client_id", clientId)
            .appendQueryParameter("redirect_uri", "oob").appendQueryParameter("scope", "basic,netdisk")
            .appendQueryParameter("display", "popup").appendQueryParameter("state", state).build();
        Dialog dialog = new Dialog(activity, android.R.style.Theme_Material_Light_NoActionBar);
        authorization = dialog;
        WebView login = new WebView(activity);
        login.getSettings().setJavaScriptEnabled(true);
        login.getSettings().setDomStorageEnabled(true);
        login.getSettings().setAllowFileAccess(false);
        login.getSettings().setAllowContentAccess(false);
        dialog.setContentView(login);
        boolean[] done = { false };
        Result finish = error -> {
            if (done[0]) return;
            done[0] = true;
            dialog.dismiss();
            callback.finish(error);
        };
        dialog.setOnDismissListener(ignored -> {
            authorization = null;
            login.destroy();
            if (!done[0]) { done[0] = true; callback.finish("已取消百度网盘授权"); }
        });
        login.setWebViewClient(new WebViewClient() {
            private boolean navigate(Uri target) {
                String host = target.getHost();
                if (AUTH_HOST.equals(host) && "/oauth/2.0/login_success".equals(target.getPath()) &&
                    ("https".equals(target.getScheme()) || "http".equals(target.getScheme())) &&
                    target.getPort() == -1 && target.getUserInfo() == null) {
                    try {
                        Uri params = Uri.parse("https://local/?" + target.getEncodedFragment());
                        String token = params.getQueryParameter("access_token");
                        String scope = params.getQueryParameter("scope");
                        long seconds = Long.parseLong(params.getQueryParameter("expires_in"));
                        String returnedState = params.getQueryParameter("state");
                        if (returnedState == null) returnedState = target.getQueryParameter("state");
                        if (!state.equals(returnedState) || token == null ||
                            !token.matches("[a-zA-Z0-9._-]{10,8192}") || scope == null ||
                            !java.util.Arrays.asList(scope.split("[ ,]+")).contains("netdisk") ||
                            seconds < 1 || seconds > 366 * 86400) throw new IOException();
                        long expires = System.currentTimeMillis() + seconds * 1000;
                        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                        cipher.init(Cipher.ENCRYPT_MODE, key());
                        JSONObject data = new JSONObject().put("clientId", clientId).put("appName", appName)
                            .put("expires", expires).put("token", token);
                        byte[] encrypted = cipher.doFinal(data.toString().getBytes(StandardCharsets.UTF_8));
                        if (!preferences.edit().putString("auth", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)
                            + "." + Base64.encodeToString(encrypted, Base64.NO_WRAP)).commit()) throw new IOException();
                        auth = new Auth(clientId, appName, token, expires);
                        finish.finish(null);
                    } catch (Exception ignored) { finish.finish("百度授权校验失败，请重新登录"); }
                    return true;
                }
                return !"https".equals(target.getScheme()) || target.getPort() != -1 || target.getUserInfo() != null ||
                    host == null || !(host.equals("baidu.com") || host.endsWith(".baidu.com"));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame() && navigate(request.getUrl());
            }
            @Override public void onPageStarted(WebView view, String value, android.graphics.Bitmap icon) {
                if (!done[0] && navigate(Uri.parse(value))) {
                    if (!done[0]) view.stopLoading();
                }
            }
            @Override public void doUpdateVisitedHistory(WebView view, String value, boolean reload) {
                if (!done[0]) navigate(Uri.parse(value));
            }
        });
        dialog.show();
        login.loadUrl(url.toString());
    }

    private static boolean within(String host, String domain) {
        return host != null && (host.equals(domain) || host.endsWith("." + domain));
    }

    private static URI endpoint(URI uri, boolean download) throws IOException {
        String host = uri.getHost(), path = uri.getPath();
        boolean api = "pan.baidu.com".equals(host) && ("/rest/2.0/xpan/file".equals(path) || "/rest/2.0/xpan/multimedia".equals(path)
            || ("/rest/2.0/xpan/nas".equals(path) && "method=uinfo".equals(uri.getRawQuery())));
        boolean upload = within(host, "pcs.baidu.com") && ("/rest/2.0/pcs/file".equals(path) || "/rest/2.0/pcs/superfile2".equals(path));
        if (!"https".equals(uri.getScheme()) || uri.getPort() != -1 || uri.getUserInfo() != null ||
            !(download ? within(host, "pcs.baidu.com") || within(host, "baidupcs.com") : api || upload)) throw new IOException();
        return uri;
    }

    private static URI withToken(URI uri, String token) {
        StringBuilder next = new StringBuilder(uri.getScheme()).append("://").append(uri.getRawAuthority())
            .append(uri.getRawPath()).append('?');
        String query = uri.getRawQuery();
        if (query != null && !query.isEmpty()) {
            for (String pair : query.split("&")) {
                String name = pair.split("=", 2)[0];
                if (!"access_token".equals(Uri.decode(name))) next.append(pair).append('&');
            }
        }
        return URI.create(next.append("access_token=").append(Uri.encode(token)).toString());
    }

    static String md5(String base64) throws Exception {
        if (base64.length() > 6 * 1024 * 1024) throw new IOException();
        byte[] hash = MessageDigest.getInstance("MD5").digest(Base64.decode(base64, Base64.NO_WRAP));
        StringBuilder text = new StringBuilder();
        for (byte value : hash) text.append(String.format(java.util.Locale.ROOT, "%02x", value & 255));
        return text.toString();
    }

    String request(String url, String form, String block, int limit) throws Exception {
        Auth session = auth;
        if (session == null || session.expires <= System.currentTimeMillis())
            return "{\"errno\":110}";
        boolean download = limit >= 0;
        if (limit > MAX_BYTES || url.length() > 16384 || form.length() > 16384 || block.length() > 6 * 1024 * 1024 ||
            (download && (!form.isEmpty() || !block.isEmpty()))) throw new IOException();
        URI current = endpoint(URI.create(url), download);
        for (int redirect = 0; redirect < 6; redirect++) {
            if (auth != session) throw new IOException();
            HttpURLConnection connection = (HttpURLConnection) withToken(current, session.token).toURL().openConnection();
            try {
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(20000);
                connection.setInstanceFollowRedirects(false);
                connection.setRequestProperty("User-Agent", "pan.baidu.com");
                if (!block.isEmpty() || !form.isEmpty()) {
                    connection.setRequestMethod("POST");
                    connection.setDoOutput(true);
                    String boundary = "kilikili-" + UUID.randomUUID();
                    connection.setRequestProperty("Content-Type", block.isEmpty()
                        ? "application/x-www-form-urlencoded" : "multipart/form-data; boundary=" + boundary);
                    try (OutputStream out = connection.getOutputStream()) {
                        if (block.isEmpty()) out.write(form.getBytes(StandardCharsets.UTF_8));
                        else {
                            out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"playlist.json\"\r\n"
                                + "Content-Type: application/octet-stream\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                            out.write(Base64.decode(block, Base64.NO_WRAP));
                            out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
                        }
                    }
                }
                int status = connection.getResponseCode();
                if (download && (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new IOException();
                    current = endpoint(current.resolve(location), true);
                    continue;
                }
                if (status < 200 || status >= 300) throw new IOException();
                int max = download ? limit : 2 * 1024 * 1024;
                if (connection.getContentLengthLong() > max) throw new IOException();
                try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[16384];
                    for (int count; (count = in.read(buffer)) != -1;) {
                        if (out.size() + count > max) throw new IOException();
                        out.write(buffer, 0, count);
                    }
                    if (auth != session) throw new IOException();
                    return out.toString("UTF-8");
                }
            } finally { connection.disconnect(); }
        }
        throw new IOException();
    }
}
