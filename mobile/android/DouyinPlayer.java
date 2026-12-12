package local.shengban.kilikili;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

final class DouyinPlayer {
    static final String ORIGIN = "https://open.douyin.com";
    private static final String SITE = "https://www.douyin.com";
    private static final String READ_PLAYER = "((metadataOnly) => { const v = document.querySelector('video');"
        + " const duration = Number.isFinite(v?.duration) && v.duration > 0 ? v.duration : 0;"
        + " const info = document.querySelector('.video-info-container');"
        + " const title = info?.querySelector('.video-desc')?.textContent?.trim() || '';"
        + " if (metadataOnly ? !title : !v?.currentSrc || !duration) return null;"
        + " if (v) { v.muted = true; v.pause(); }"
        + " return {page:location.href,...(metadataOnly ? {} : {src:v.currentSrc}),duration,title,"
        + " artist:info?.querySelector('.video-title')?.textContent?.trim()?.replace(/^@\\s*/, '') || '',"
        + " cover:v?.poster || navigator.mediaSession?.metadata?.artwork?.[0]?.src || ''}; })(";
    private static final String READ_MISSING = "(() => {"
        + " const prompt = document.querySelector('#douyin-right-container p[data-e2e=\"error-page\"]');"
        + " return { page: location.href.split(/[?#]/, 1)[0],"
        + " missing: prompt?.innerText.trim() === '你要观看的视频不存在'"
        + " && prompt.checkVisibility?.({opacityProperty:true,visibilityProperty:true}) === true }; })()";
    private final WebView web;
    private final String playerAgent;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long revision;
    private boolean closed;
    private String verifying = "";

    interface Callback { void complete(JSONObject media, boolean missing); }

    DouyinPlayer(android.content.Context context) {
        web = new WebView(context);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMediaPlaybackRequiresUserGesture(true);
        playerAgent = web.getSettings().getUserAgentString().replace("; wv", "").replace(" Version/4.0", "");
        web.getSettings().setUserAgentString(playerAgent);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame()
                    || (!isPlayer(request.getUrl()) && !isVerifiedPage(request.getUrl().toString()));
            }
        });
    }

    private static boolean isPlayer(Uri uri) {
        return "https".equals(uri.getScheme()) && "open.douyin.com".equals(uri.getHost())
            && uri.getPort() == -1 && uri.getUserInfo() == null && "/player/video".equals(uri.getPath());
    }

    private boolean isVerifiedPage(String url) {
        return url != null && !verifying.isEmpty() && verifying.equals(url.split("[?#]", 2)[0]);
    }

    void resolve(String id, Callback callback) { load(id, false, callback); }

    void readMetadata(String id, Callback callback) { load(id, true, callback); }

    private void load(String id, boolean metadataOnly, Callback callback) {
        if (closed) return;
        long request = ++revision;
        String url = ORIGIN + "/player/video?vid=" + id + "&autoplay=0";
        web.stopLoading();
        verifying = "";
        web.getSettings().setUserAgentString(playerAgent);
        web.loadUrl(url);
        String script = READ_PLAYER + metadataOnly + ")";
        poll(url, script, request, android.os.SystemClock.elapsedRealtime() + (metadataOnly ? 9000 : 17000),
            metadataOnly ? "" : SITE + "/video/" + id, callback);
    }

    private void poll(String url, String script, long request, long until, String verifyUrl, Callback callback) {
        handler.postDelayed(() -> {
            if (closed || request != revision) return;
            if (android.os.SystemClock.elapsedRealtime() >= until) {
                if (verifyUrl.isEmpty()) callback.complete(null, false);
                else {
                    verifying = verifyUrl;
                    web.stopLoading();
                    web.getSettings().setUserAgentString(DouyinCollections.DESKTOP_AGENT);
                    web.loadUrl(verifyUrl);
                    pollMissing(request, android.os.SystemClock.elapsedRealtime() + 7500, callback);
                }
                return;
            }
            if (!url.equals(web.getUrl())) {
                poll(url, script, request, until, verifyUrl, callback);
                return;
            }
            web.evaluateJavascript(script, result -> {
                if (closed || request != revision) return;
                if (url.equals(web.getUrl()) && result != null && result.startsWith("{")) {
                    try {
                        JSONObject media = new JSONObject(result);
                        if (url.equals(media.optString("page"))) {
                            callback.complete(media, false);
                            return;
                        }
                    } catch (org.json.JSONException ignored) {}
                }
                poll(url, script, request, until, verifyUrl, callback);
            });
        }, 300);
    }

    private void pollMissing(long request, long until, Callback callback) {
        handler.postDelayed(() -> {
            if (closed || request != revision) return;
            if (android.os.SystemClock.elapsedRealtime() >= until) {
                finishMissing(false, callback);
                return;
            }
            if (!isVerifiedPage(web.getUrl())) {
                pollMissing(request, until, callback);
                return;
            }
            web.evaluateJavascript(READ_MISSING, result -> {
                if (closed || request != revision) return;
                if (result != null && result.startsWith("{")) {
                    try {
                        JSONObject page = new JSONObject(result);
                        if (verifying.equals(page.optString("page")) && page.optBoolean("missing")
                            && isVerifiedPage(web.getUrl())) {
                            finishMissing(true, callback);
                            return;
                        }
                    } catch (org.json.JSONException ignored) {}
                }
                pollMissing(request, until, callback);
            });
        }, 300);
    }

    private void finishMissing(boolean missing, Callback callback) {
        verifying = "";
        web.stopLoading();
        callback.complete(null, missing);
    }

    void close() {
        closed = true;
        handler.removeCallbacksAndMessages(null);
        web.destroy();
    }
}
