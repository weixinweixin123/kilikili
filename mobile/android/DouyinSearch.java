package local.shengban.kilikili;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

final class DouyinSearch {
    interface Callback { void complete(String tracks, String error); }

    private final Context context;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView page;
    private String reader;

    DouyinSearch(Context context) { this.context = context; }

    void start(String keyword, Callback callback) {
        close();
        try {
            if (reader == null) {
                try (InputStream input = context.getAssets().open("douyin-search.js")) {
                    ByteArrayOutputStream output = new ByteArrayOutputStream();
                    byte[] buffer = new byte[4096];
                    for (int count; (count = input.read(buffer)) != -1;) output.write(buffer, 0, count);
                    reader = new String(output.toByteArray(), StandardCharsets.UTF_8);
                }
            }
            String path = "/search/" + keyword;
            WebView browser = page = new WebView(context);
            browser.getSettings().setJavaScriptEnabled(true);
            browser.getSettings().setDomStorageEnabled(true);
            browser.getSettings().setAllowFileAccess(false);
            browser.getSettings().setAllowContentAccess(false);
            browser.getSettings().setMediaPlaybackRequiresUserGesture(true);
            browser.getSettings().setUserAgentString(DouyinCollections.DESKTOP_AGENT);
            browser.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    return !request.isForMainFrame() || !isSearchPage(request.getUrl(), path);
                }
            });
            browser.measure(View.MeasureSpec.makeMeasureSpec(1200, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY));
            browser.layout(0, 0, 1200, 800);
            handler.postDelayed(() -> finish(browser, callback, "", "暂时无法读取抖音搜索结果，可打开抖音搜索"), 12_000);
            browser.loadUrl(DouyinCollections.ORIGIN + "/search/" + Uri.encode(keyword) + "?type=video");
            poll(browser, path, callback);
        } catch (IOException | RuntimeException error) {
            close();
            callback.complete("", "暂时无法读取抖音搜索结果，可打开抖音搜索");
        }
    }

    private static boolean isSearchPage(Uri uri, String path) {
        return "https".equals(uri.getScheme()) && "www.douyin.com".equals(uri.getHost())
            && uri.getPort() == -1 && uri.getUserInfo() == null && path.equals(uri.getPath())
            && "video".equals(uri.getQueryParameter("type"));
    }

    private void poll(WebView browser, String path, Callback callback) {
        handler.postDelayed(() -> {
            if (browser != page) return;
            String url = browser.getUrl();
            if (url == null || !isSearchPage(Uri.parse(url), path)) { poll(browser, path, callback); return; }
            browser.evaluateJavascript(reader, value -> {
                if (browser != page) return;
                String current = browser.getUrl();
                if (current != null && isSearchPage(Uri.parse(current), path) && value != null && value.startsWith("{")) {
                    try {
                        JSONObject payload = new JSONObject(value);
                        if (payload.optBoolean("login")) {
                            finish(browser, callback, "", "请打开抖音搜索，登录后再试");
                            return;
                        }
                        if (payload.optJSONArray("tracks") != null && value.length() <= 128_000) {
                            finish(browser, callback, payload.getJSONArray("tracks").toString(), "");
                            return;
                        }
                    } catch (org.json.JSONException ignored) { /* Wait for the next page snapshot. */ }
                }
                poll(browser, path, callback);
            });
        }, 400);
    }

    private void finish(WebView browser, Callback callback, String tracks, String error) {
        if (browser != page) return;
        close();
        callback.complete(tracks, error);
    }

    void close() {
        handler.removeCallbacksAndMessages(null);
        WebView browser = page;
        page = null;
        if (browser != null) {
            browser.stopLoading();
            browser.destroy();
        }
    }
}
