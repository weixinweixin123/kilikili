package local.shengban.kilikili;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Locale;

final class DouyinCollections {
    static final String ORIGIN = "https://www.douyin.com";
    static final String PROFILE = ORIGIN + "/user/self?from_tab_name=main&showTab=favorite_collection";
    static final String DESKTOP_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final String[] AUTH_COOKIE_NAMES = {"sessionid", "sessionid_ss", "sid_guard", "sid_tt", "uid_tt", "uid_tt_ss",
        "sid_ucp_v1", "ssid_ucp_v1", "passport_auth_status", "passport_auth_status_ss"};
    private static final int MAX_REPLY_CHARS = 8 * 1024 * 1024;
    private static final long READ_IDLE_MS = 30_000L;
    private static final long READ_MAX_MS = 360_000L;
    private final Context context;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable readTimeout = this::finishTimeout;
    private final ArrayDeque<Request> requests = new ArrayDeque<>();
    private WebView page;
    private ScriptHandler collectionScript;
    private Request active;
    private String collector;
    private String requestError = "";
    private boolean closed;

    interface Callback { void complete(String value, String error); }

    private static final class Request {
        final String id;
        final String account;
        final Callback callback;
        Request(String id, String account, Callback callback) {
            this.id = id;
            this.account = account;
            this.callback = callback;
        }
    }

    DouyinCollections(Context context) { this.context = context; }

    static boolean available() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
    }

    static String account() {
        String cookies = CookieManager.getInstance().getCookie(ORIGIN + "/");
        if (cookies == null) return "";
        String uid = "", backupUid = "";
        boolean signedIn = false;
        for (String cookie : cookies.split(";")) {
            String[] pair = cookie.trim().split("=", 2);
            if (pair.length != 2 || pair[1].isEmpty()) continue;
            if ("sessionid".equals(pair[0]) || "sessionid_ss".equals(pair[0])) signedIn = true;
            if ("uid_tt".equals(pair[0])) uid = pair[1];
            if ("uid_tt_ss".equals(pair[0])) backupUid = pair[1];
        }
        if (uid.isEmpty()) uid = backupUid;
        if (!signedIn || uid.isEmpty()) return "";
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(uid.getBytes(StandardCharsets.UTF_8));
            StringBuilder key = new StringBuilder("favorites-");
            for (int i = 0; i < 12; i++) key.append(String.format(Locale.ROOT, "%02x", digest[i] & 0xff));
            return key.toString();
        } catch (NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
    }

    static void logout(ValueCallback<Boolean> completed) {
        CookieManager cookies = CookieManager.getInstance();
        String[] hosts = {"douyin.com", "www.douyin.com", "sso.douyin.com"};
        int[] remaining = {AUTH_COOKIE_NAMES.length * hosts.length * 2};
        ValueCallback<Boolean> expired = ignored -> {
            if (--remaining[0] != 0) return;
            cookies.flush();
            completed.onReceiveValue(account().isEmpty());
        };
        for (String host : hosts) {
            String url = "https://" + host + "/";
            for (String name : AUTH_COOKIE_NAMES) {
                String cookie = name + "=; Max-Age=0; Path=/; Secure; HttpOnly";
                cookies.setCookie(url, cookie, expired);
                cookies.setCookie(url, cookie + "; Domain=" + host, expired);
            }
        }
    }

    void read(String id, Callback callback) {
        if (closed) return;
        String account = account();
        if (account.isEmpty()) {
            callback.complete("", "请先在应用内登录抖音");
            return;
        }
        if (id.startsWith("favorites-") && !id.equals(account)) {
            callback.complete("", "请登录绑定时使用的抖音账号");
            return;
        }
        if (requests.size() >= 5) {
            callback.complete("", "抖音收藏夹读取任务较多，请稍后重试");
            return;
        }
        requests.addLast(new Request(id, account, callback));
        if (active == null) startNext();
    }

    private void startNext() {
        if (closed || requests.isEmpty()) return;
        Request request = active = requests.removeFirst();
        try {
            if (!available()) {
                finish("", "请更新 Android 系统 WebView 后重试");
                return;
            }
            if (accountChanged(request)) return;
            WebView browser = page = new WebView(context);
            browser.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
            browser.getSettings().setJavaScriptEnabled(true);
            browser.getSettings().setDomStorageEnabled(true);
            browser.getSettings().setAllowFileAccess(false);
            browser.getSettings().setAllowContentAccess(false);
            browser.getSettings().setMediaPlaybackRequiresUserGesture(true);
            browser.getSettings().setUserAgentString(DESKTOP_AGENT);
            browser.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest navigation) {
                    Uri url = navigation.getUrl();
                    return !navigation.isForMainFrame() || !"https".equals(url.getScheme()) ||
                        !"www.douyin.com".equals(url.getHost()) || url.getUserInfo() != null || url.getPort() != -1;
                }
            });
            int width = View.MeasureSpec.makeMeasureSpec(1200, View.MeasureSpec.EXACTLY);
            int height = View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY);
            browser.measure(width, height);
            browser.layout(0, 0, 1200, 800);
            long deadline = SystemClock.elapsedRealtime() + READ_MAX_MS;
            handler.postDelayed(readTimeout, READ_IDLE_MS);
            openCandidate(request, deadline, 0);
        } catch (IOException | RuntimeException error) {
            finish("", "无法打开抖音收藏夹，请稍后重试");
        }
    }

    private String script() throws IOException {
        if (collector == null) {
            try (InputStream in = context.getAssets().open("douyin-collection.js")) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                for (int count; (count = in.read(buffer)) != -1;) output.write(buffer, 0, count);
                collector = new String(output.toByteArray(), StandardCharsets.UTF_8);
            }
        }
        return collector;
    }

    private void openCandidate(Request request, long deadline, int candidate) throws IOException {
        requestError = "";
        if (collectionScript != null) collectionScript.remove();
        String source = script().replace("KILIKILI_COLLECTION_ATTEMPT", Integer.toString(candidate))
            .replace("KILIKILI_COLLECTION_ID", JSONObject.quote(request.id));
        collectionScript = WebViewCompat.addDocumentStartJavaScript(page, source, Collections.singleton(ORIGIN));
        page.loadUrl(PROFILE);
        poll(request, deadline, candidate, 0);
    }

    private boolean accountChanged(Request request) {
        if (request.account.equals(account())) return false;
        finish("", "抖音账号已变化，请重新读取");
        return true;
    }

    private void poll(Request request, long deadline, int candidate, int progress) {
        handler.postDelayed(() -> {
            if (request != active || closed || accountChanged(request)) return;
            page.evaluateJavascript("window.kilikiliReadCollection?.(" + candidate + ") ?? null", result -> {
                if (request != active || closed || accountChanged(request)) return;
                long remaining = deadline - SystemClock.elapsedRealtime();
                if (remaining <= 0) { readTimeout.run(); return; }
                if (result == null || "null".equals(result)) {
                    poll(request, deadline, candidate, progress);
                    return;
                }
                if (result.length() > MAX_REPLY_CHARS) {
                    finish("", "抖音收藏夹内容太多");
                    return;
                }
                try {
                    JSONObject payload = new JSONObject(result);
                    if (payload.has("progress")) {
                        int current = payload.getInt("progress");
                        requestError = payload.optString("requestError");
                        if (current > progress) {
                            handler.removeCallbacks(readTimeout);
                            handler.postDelayed(readTimeout, Math.min(READ_IDLE_MS, remaining));
                        }
                        poll(request, deadline, candidate, Math.max(progress, current));
                        return;
                    }
                    if (payload.optBoolean("nextCandidate")) {
                        openCandidate(request, deadline, candidate + 1);
                        return;
                    }
                    String error = payload.optString("error");
                    if (!error.isEmpty()) { finish("", error); return; }
                    if (request.id.isEmpty()) {
                        JSONArray folders = payload.getJSONArray("folders");
                        folders.put(new JSONObject().put("id", request.account).put("name", "全部收藏"));
                    } else if (!request.id.equals(payload.optString("id")) || payload.optJSONArray("tracks") == null) {
                        finish("", "抖音收藏夹响应无效");
                        return;
                    }
                    finish(payload.toString(), "");
                } catch (org.json.JSONException | IOException | RuntimeException error) {
                    finish("", "抖音收藏夹响应无效");
                }
            });
        }, 600);
    }

    private void finishTimeout() {
        if (active == null) return;
        if (accountChanged(active)) return;
        finish("", requestError.isEmpty() ? "读取抖音收藏超时，请打开抖音页面检查登录状态" : requestError);
    }

    private void finish(String value, String error) {
        handler.removeCallbacks(readTimeout);
        Request done = active;
        active = null;
        disposePage();
        done.callback.complete(value, error);
        handler.post(() -> { if (active == null) startNext(); });
    }

    private void disposePage() {
        if (page == null) return;
        if (collectionScript != null) collectionScript.remove();
        collectionScript = null;
        page.stopLoading();
        page.destroy();
        page = null;
    }

    void invalidateSession() {
        String error = "抖音账号已变化，请重新读取";
        while (!requests.isEmpty()) requests.removeFirst().callback.complete("", error);
        if (active != null) finish("", error);
    }

    void close() {
        closed = true;
        handler.removeCallbacksAndMessages(null);
        requests.clear();
        active = null;
        disposePage();
    }
}
