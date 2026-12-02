package local.shengban.kilikili;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/";
    private static final int PICK_BACKUP = 1;
    private static final int SAVE_BACKUP = 2;
    private static final int MAX_BACKUP_BYTES = 32 * 1024 * 1024;
    private static final int BACKGROUND = Color.rgb(23, 25, 31);
    private static final String PAGE_POLICY = "default-src 'none'; script-src 'self'; style-src 'self';"
        + " connect-src 'self'; media-src 'self' blob:; img-src 'self' https://*.hdslb.com https://*.biliimg.com https://*.music.126.net;"
        + " base-uri 'none'; frame-src 'none'; form-action 'none'; object-src 'none'";

    private final MusicNetwork network = new MusicNetwork();
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final ExecutorService cloud = Executors.newSingleThreadExecutor();
    private BaiduSync baidu;
    private WebView web;
    private ValueCallback<Uri[]> picker;
    private byte[] pendingBackup;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        baidu = new BaiduSync(this);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BACKGROUND);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            } else {
                view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        if (android.os.Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else root.setFitsSystemWindows(true);
        getWindow().setStatusBarColor(BACKGROUND);
        getWindow().setNavigationBarColor(BACKGROUND);

        web = new WebView(this);
        web.setBackgroundColor(BACKGROUND);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new AppActions(), "KilikiliAndroid");
        web.setWebViewClient(new LocalFiles(getAssets()));
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/json", "text/plain", "application/octet-stream" });
                try { startActivityForResult(intent, PICK_BACKUP); }
                catch (ActivityNotFoundException error) {
                    picker = null;
                    callback.onReceiveValue(null);
                    message("无法打开系统文件选择器。");
                }
                return true;
            }
        });
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        web.loadUrl(HOME);
    }

    private final class LocalFiles extends WebViewClient {
        private final AssetManager assets;
        LocalFiles(AssetManager assets) { this.assets = assets; }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            return !"https".equals(uri.getScheme()) || !HOST.equals(uri.getHost()) || uri.getPort() != -1;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!"https".equals(uri.getScheme()) || !HOST.equals(uri.getHost()) || uri.getPort() != -1) return null;
            String path = uri.getPath();
            if (path == null || !"GET".equals(request.getMethod())) return MusicNetwork.failure(404, "Not Found");
            if (!request.isForMainFrame() && (path.startsWith("/api/") || path.startsWith("/media/"))) {
                return network.respond(uri, request.getRequestHeaders());
            }
            if ("/".equals(path)) path = "/index.html";
            String mime;
            if ("/index.html".equals(path)) mime = "text/html";
            else if (path.matches("/assets/[A-Za-z0-9_.-]+\\.js")) mime = "text/javascript";
            else if (path.matches("/assets/[A-Za-z0-9_.-]+\\.css")) mime = "text/css";
            else return MusicNetwork.failure(404, "Not Found");
            try {
                Map<String, String> headers = new HashMap<>();
                headers.put("Content-Security-Policy", PAGE_POLICY);
                headers.put("X-Content-Type-Options", "nosniff");
                return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, assets.open("web" + path));
            } catch (IOException error) { return MusicNetwork.failure(404, "Not Found"); }
        }
    }

    public final class AppActions {
        @JavascriptInterface public String baiduStatus() { return baidu.status(); }
        @JavascriptInterface public void baiduLogout() { baidu.logout(); }
        @JavascriptInterface public void baiduAuthorize(String id, String clientId, String appName) {
            if (!validCloudCall(id)) return;
            runOnUiThread(() -> baidu.authorize(MainActivity.this, clientId, appName,
                error -> cloudResult(id, baidu.status(), error)));
        }
        @JavascriptInterface public String baiduMd5(String block) {
            try { return BaiduSync.md5(block); } catch (Exception ignored) { return ""; }
        }
        @JavascriptInterface public void baiduRequest(String id, String url, String form, String block, int limit) {
            if (!validCloudCall(id)) return;
            cloud.execute(() -> {
                try { cloudResult(id, baidu.request(url, form, block, limit), null); }
                catch (Exception ignored) { cloudResult(id, "", "百度网盘连接失败或超时，请稍后重试"); }
            });
        }
        @JavascriptInterface public void openSource(String url) {
            if (url == null || url.length() > 4096) return;
            Uri uri = Uri.parse(url);
            String host = uri.getHost();
            if (!"https".equals(uri.getScheme()) || uri.getPort() != -1 || uri.getUserInfo() != null
                || !("www.bilibili.com".equals(host) || "music.163.com".equals(host)
                    || "search.bilibili.com".equals(host))) return;
            runOnUiThread(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                catch (ActivityNotFoundException error) { message("没有可打开来源的应用。"); }
            });
        }

        @JavascriptInterface public void exportBackup(String json) {
            if (json == null || json.length() > MAX_BACKUP_BYTES) return;
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > MAX_BACKUP_BYTES) return;
            runOnUiThread(() -> {
                if (pendingBackup != null) return;
                pendingBackup = bytes;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, "kilikili-playlists.json");
                try { startActivityForResult(intent, SAVE_BACKUP); }
                catch (ActivityNotFoundException error) {
                    pendingBackup = null;
                    message("无法打开系统文件选择器。");
                }
            });
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_BACKUP && picker != null) {
            ValueCallback<Uri[]> callback = picker;
            picker = null;
            Uri uri = data == null ? null : data.getData();
            callback.onReceiveValue(result == RESULT_OK && uri != null && "content".equals(uri.getScheme())
                ? new Uri[] { uri } : null);
        }
        if (request == SAVE_BACKUP) {
            byte[] bytes = pendingBackup;
            pendingBackup = null;
            Uri uri = data == null ? null : data.getData();
            if (result != RESULT_OK || bytes == null || uri == null || !"content".equals(uri.getScheme())) return;
            files.execute(() -> {
                try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new IOException();
                    output.write(bytes);
                } catch (IOException | SecurityException error) {
                    runOnUiThread(() -> message("歌单备份保存失败，请重试。"));
                    return;
                }
                runOnUiThread(() -> message("歌单备份已保存。"));
            });
        }
    }

    private void message(String value) { Toast.makeText(this, value, Toast.LENGTH_SHORT).show(); }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    private boolean validCloudCall(String id) {
        return id != null && id.matches("[a-f0-9-]{36}") && !cloud.isShutdown();
    }

    private void cloudResult(String id, String value, String error) {
        runOnUiThread(() -> {
            if (isDestroyed() || web == null) return;
            web.evaluateJavascript("window.kilikiliBaiduResult(" + org.json.JSONObject.quote(id) + ","
                + org.json.JSONObject.quote(value) + "," + org.json.JSONObject.quote(error == null ? "" : error) + ")", null);
        });
    }

    @Override protected void onDestroy() {
        baidu.close();
        cloud.shutdownNow();
        if (picker != null) picker.onReceiveValue(null);
        web.removeJavascriptInterface("KilikiliAndroid");
        web.destroy();
        files.shutdown();
        super.onDestroy();
    }
}
