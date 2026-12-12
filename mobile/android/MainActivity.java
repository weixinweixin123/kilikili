package local.shengban.kilikili;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Toast;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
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
        + " connect-src 'self'; media-src 'self' blob:; img-src 'self' https://*.hdslb.com https://*.biliimg.com https://*.music.126.net https://*.douyinpic.com https://*.douyincdn.com https://*.byteimg.com https://y.gtimg.cn https://qpic.y.qq.com;"
        + " base-uri 'none'; frame-src 'none'; form-action 'none'; object-src 'none'";

    private final MusicNetwork network = new MusicNetwork();
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final ExecutorService cloud = Executors.newSingleThreadExecutor();
    private BaiduSync baidu;
    private DouyinPlayer douyin;
    private DouyinPlayer douyinMetadata;
    private DouyinCollections douyinCollections;
    private volatile int douyinCollectionSession;
    private volatile boolean douyinSigningOut;
    private DouyinSearch douyinSearch;
    private Dialog douyinBrowser;
    private AlertDialog douyinLogoutDialog;
    private Dialog qqMusicAccountDialog;
    private boolean qqMusicSigningOut;
    private WebView web;
    private ConnectivityManager connectivity;
    private volatile ConnectivityManager.NetworkCallback connectivityCallback;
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
        watchNetworkRecovery();
        web.loadUrl(HOME);
    }

    private void watchNetworkRecovery() {
        connectivity = getSystemService(ConnectivityManager.class);
        if (connectivity == null) return;
        ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
            private Network reachableNetwork;
            private boolean reachableNetworkValidated;

            @Override public void onCapabilitiesChanged(Network connection, NetworkCapabilities capabilities) {
                boolean validated = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                // Android's validation probe can fail while the music provider remains reachable.
                boolean canRetry = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        && !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL);
                if (!validated && !canRetry) {
                    onLost(connection);
                    return;
                }
                boolean recovered = !connection.equals(reachableNetwork) || validated && !reachableNetworkValidated;
                reachableNetwork = connection;
                reachableNetworkValidated = validated;
                if (!recovered) return;
                runOnUiThread(() -> {
                    if (connectivityCallback != this || isDestroyed()) return;
                    web.evaluateJavascript("window.dispatchEvent(new Event('kilikilinetworkrestored'))", null);
                });
            }

            @Override public void onLost(Network connection) {
                if (connection.equals(reachableNetwork)) reachableNetwork = null;
            }
        };
        try {
            connectivity.registerDefaultNetworkCallback(callback);
            connectivityCallback = callback;
        } catch (RuntimeException unavailable) {
            // The app can still use WebView's online event if Android cannot register a callback.
        }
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
        @JavascriptInterface public boolean hasNetworkRecoveryEvents() {
            return connectivityCallback != null;
        }

        @JavascriptInterface public void openQQMusicLogin() {
            runOnUiThread(() -> showQQMusicLogin());
        }

        @JavascriptInterface public void logoutQQMusic() {
            runOnUiThread(() -> confirmQQMusicLogout());
        }

        @JavascriptInterface public void browseDouyin(String url) {
            if (url == null || url.length() > 4096 || !isDouyinPage(Uri.parse(url))) return;
            runOnUiThread(() -> showDouyinBrowser(url));
        }

        @JavascriptInterface public void searchDouyin(String request, String keyword) {
            if (!validCloudCall(request) || keyword == null || keyword.trim().isEmpty() || keyword.length() > 500) return;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                if (douyinSearch == null) douyinSearch = new DouyinSearch(MainActivity.this);
                douyinSearch.start(keyword, (tracks, error) -> {
                    if (!isDestroyed()) web.evaluateJavascript("window.kilikiliDouyinSearch?.("
                        + org.json.JSONObject.quote(request) + "," + org.json.JSONObject.quote(tracks)
                        + "," + org.json.JSONObject.quote(error) + ")", null);
                });
            });
        }

        @JavascriptInterface public void openDouyinCollections() {
            runOnUiThread(() -> showDouyinBrowser(DouyinCollections.PROFILE));
        }

        @JavascriptInterface public void logoutDouyin() {
            runOnUiThread(() -> confirmDouyinLogout());
        }

        @JavascriptInterface public boolean douyinSignedIn() {
            return !douyinFavoritesId().isEmpty();
        }

        @JavascriptInterface public String douyinFavoritesId() {
            return douyinSigningOut ? "" : DouyinCollections.account();
        }

        @JavascriptInterface public int douyinCollectionSession() {
            return douyinCollectionSession;
        }

        @JavascriptInterface public void readDouyinCollections(String request, String source) {
            if (!validCloudCall(request) || source == null ||
                !(source.isEmpty() || source.matches("(?:favorites-[a-f0-9]{24}|[1-9][0-9]{9,24})"))) return;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                DouyinCollections.Callback reply = (value, error) -> {
                    if (!isDestroyed()) web.evaluateJavascript("window.kilikiliDouyinCollections("
                        + org.json.JSONObject.quote(request) + "," + org.json.JSONObject.quote(value)
                        + "," + org.json.JSONObject.quote(error) + ")", null);
                };
                if (douyinSigningOut) {
                    reply.complete("", "抖音账号正在退出");
                    return;
                }
                if (douyinCollections == null) douyinCollections = new DouyinCollections(MainActivity.this);
                douyinCollections.read(source, reply);
            });
        }

        @JavascriptInterface public void resolveDouyinMedia(String request, String id) {
            if (!validCloudCall(request) || id == null || !id.matches("[0-9]{10,25}")) return;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                if (network.hasFreshDouyinStream(id)) {
                    douyinMediaResult(request, true, false);
                    return;
                }
                if (douyin == null) douyin = new DouyinPlayer(MainActivity.this);
                douyin.resolve(id, (media, missing) -> {
                    boolean available = media != null && network.useDouyinStream(id, media.optString("src"));
                    douyinMediaResult(request, available, missing);
                });
            });
        }

        @JavascriptInterface public void readDouyinMetadata(String request, String id) {
            if (!validCloudCall(request) || id == null || !id.matches("[0-9]{10,25}")) return;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                if (douyinMetadata == null) douyinMetadata = new DouyinPlayer(MainActivity.this);
                douyinMetadata.readMetadata(id, (media, missing) -> {
                    if (isDestroyed()) return;
                    if (media != null) media.remove("page");
                    web.evaluateJavascript("window.kilikiliDouyinMetadata(" + org.json.JSONObject.quote(request)
                        + "," + org.json.JSONObject.quote(media == null ? "" : media.toString()) + ")", null);
                });
            });
        }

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
                    || "search.bilibili.com".equals(host) || "www.douyin.com".equals(host) || "y.qq.com".equals(host)
                    || "douyin.com".equals(host) || "v.douyin.com".equals(host) || "m.douyin.com".equals(host)
                    || "www.iesdouyin.com".equals(host))) return;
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

    private void notifyQQMusicAccount(boolean changed) {
        if (isDestroyed() || web == null) return;
        String event = changed ? "kilikiliqqaccountchange" : "kilikiliqqbrowseclosed";
        web.evaluateJavascript("window.dispatchEvent(new Event('" + event + "'))", null);
    }

    private void confirmQQMusicLogout() {
        if (isDestroyed() || qqMusicAccountDialog != null || qqMusicSigningOut) return;
        AlertDialog confirmation = new AlertDialog.Builder(this)
            .setTitle("退出 QQ 音乐")
            .setMessage("确定退出本应用中的 QQ 音乐账号？")
            .setNegativeButton("取消", null)
            .setPositiveButton("退出登录", (dialog, which) -> {
                qqMusicSigningOut = true;
                QQMusicSession.logout(success -> {
                    qqMusicSigningOut = false;
                    if (isDestroyed()) return;
                    notifyQQMusicAccount(true);
                    if (!success) message("QQ 音乐退出失败，请在管理账号页面重试。");
                });
            }).create();
        qqMusicAccountDialog = confirmation;
        confirmation.setOnDismissListener(dialog -> qqMusicAccountDialog = null);
        confirmation.show();
    }

    private void showQQMusicLogin() {
        if (isDestroyed() || qqMusicAccountDialog != null || qqMusicSigningOut) return;
        List<Map<String, String>> loginBefore = QQMusicSession.loginCookies();
        Dialog dialog = new Dialog(this, android.R.style.Theme_Material_Light_NoActionBar);
        qqMusicAccountDialog = dialog;
        WebView page = new WebView(this);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);
        page.getSettings().setAllowContentAccess(false);
        page.getSettings().setMediaPlaybackRequiresUserGesture(true);
        page.getSettings().setUseWideViewPort(true);
        page.getSettings().setLoadWithOverviewMode(true);
        page.getSettings().setUserAgentString(DouyinCollections.DESKTOP_AGENT);
        CookieManager.getInstance().setAcceptThirdPartyCookies(page, true);
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                return !"https".equals(uri.getScheme()) || uri.getPort() != -1 || uri.getUserInfo() != null || host == null
                    || !host.matches("(?:[yi]\\.qq\\.com|(?:ssl|xui)\\.ptlogin2\\.qq\\.com|ptlogin2\\.qq\\.com|graph\\.qq\\.com|open\\.weixin\\.qq\\.com)");
            }
        });
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        Button done = new Button(this);
        done.setText("返回 kilikili");
        done.setOnClickListener(view -> dialog.dismiss());
        root.addView(done);
        root.addView(page, new LinearLayout.LayoutParams(-1, 0, 1));
        dialog.setContentView(root);
        dialog.setOnDismissListener(ignored -> {
            qqMusicAccountDialog = null;
            root.removeView(page);
            page.stopLoading();
            page.destroy();
            CookieManager.getInstance().flush();
            notifyQQMusicAccount(!loginBefore.equals(QQMusicSession.loginCookies()));
        });
        dialog.show();
        page.loadUrl("https://y.qq.com/");
    }

    private static boolean isDouyinPage(Uri uri) {
        String host = uri.getHost();
        return "https".equals(uri.getScheme()) && uri.getPort() == -1 && uri.getUserInfo() == null
            && ("www.douyin.com".equals(host) || "douyin.com".equals(host) || "m.douyin.com".equals(host)
                || "www.iesdouyin.com".equals(host) || "v.douyin.com".equals(host));
    }

    private static String douyinVideoId(String url) {
        if (url == null) return null;
        Uri uri = Uri.parse(url);
        if (!isDouyinPage(uri) || "v.douyin.com".equals(uri.getHost())) return null;
        String path = uri.getPath();
        if (path == null) return null;
        if (path.matches("^/(?:share/)?video/[0-9]{10,25}/?$")) return uri.getLastPathSegment();
        if (!(path.isEmpty() || path.equals("/") || path.matches("^/(?:search|user|jingxuan|recommend)(?:/.*)?$"))) return null;
        String id = uri.getQueryParameter("modal_id");
        return id != null && id.matches("[0-9]{10,25}") ? id : null;
    }

    private void notifyDouyinAccountChanged() {
        if (!isDestroyed() && web != null) {
            web.evaluateJavascript("window.dispatchEvent(new Event('kilikilidouyinaccountchange'))", null);
        }
    }

    private void confirmDouyinLogout() {
        if (isDestroyed() || douyinBrowser != null || douyinLogoutDialog != null || douyinSigningOut || DouyinCollections.account().isEmpty()) return;
        AlertDialog confirmation = new AlertDialog.Builder(this)
            .setTitle("退出抖音")
            .setMessage("确定退出本应用中的抖音账号？")
            .setNegativeButton("取消", null)
            .setPositiveButton("退出登录", (dialog, which) -> {
                douyinSigningOut = true;
                douyinCollectionSession++;
                if (douyinCollections != null) douyinCollections.invalidateSession();
                DouyinCollections.logout(success -> {
                    douyinSigningOut = false;
                    if (isDestroyed()) return;
                    notifyDouyinAccountChanged();
                    if (!success) message("抖音退出失败，请在管理账号页面重试。");
                });
            }).create();
        douyinLogoutDialog = confirmation;
        confirmation.setOnDismissListener(dialog -> douyinLogoutDialog = null);
        confirmation.show();
    }

    private void showDouyinBrowser(String url) {
        if (isDestroyed() || douyinSigningOut || douyinLogoutDialog != null) return;
        if (douyinBrowser != null) douyinBrowser.dismiss();
        String accountBefore = DouyinCollections.account();
        boolean collectionsPage = DouyinCollections.PROFILE.equals(url);
        Dialog dialog = new Dialog(this, android.R.style.Theme_Material_Light_NoActionBar);
        douyinBrowser = dialog;
        WebView page = new WebView(this);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);
        page.getSettings().setAllowContentAccess(false);
        page.getSettings().setMediaPlaybackRequiresUserGesture(true);
        page.getSettings().setUseWideViewPort(true);
        page.getSettings().setLoadWithOverviewMode(true);
        page.getSettings().setUserAgentString(DouyinCollections.DESKTOP_AGENT);
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || !isDouyinPage(request.getUrl());
            }
        });
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        LinearLayout actions = new LinearLayout(this);
        Button back = new Button(this);
        back.setText("返回");
        back.setOnClickListener(view -> { if (page.canGoBack()) page.goBack(); else dialog.dismiss(); });
        Button select = new Button(this);
        select.setText("选取当前视频");
        select.setOnClickListener(view -> {
            String id = douyinVideoId(page.getUrl());
            if (id == null) { message("请先打开一条抖音视频。"); return; }
            select.setEnabled(false);
            String quotedId = org.json.JSONObject.quote(id);
            String titleScript = "(id => { const details = [...document.querySelectorAll('[data-e2e-aweme-id]')]"
                + ".find(node => node.getAttribute('data-e2e-aweme-id') === id && node.getClientRects().length);"
                + " const title = details?.querySelector('h1')?.innerText; return typeof title === 'string' ? title.trim().slice(0, 300) : ''; })("
                + quotedId + ")";
            page.evaluateJavascript(titleScript, result -> {
                if (isDestroyed() || douyinBrowser != dialog) return;
                if (!id.equals(douyinVideoId(page.getUrl()))) {
                    select.setEnabled(true);
                    return;
                }
                String title = "";
                try {
                    Object value = result == null ? null : new org.json.JSONArray("[" + result + "]").opt(0);
                    if (value instanceof String) title = (String) value;
                } catch (org.json.JSONException ignored) {}
                web.evaluateJavascript("window.kilikiliDouyinSelected?.(" + quotedId + ","
                    + org.json.JSONObject.quote(title) + ")", null);
                dialog.dismiss();
            });
        });
        actions.addView(back);
        if (!collectionsPage) actions.addView(select);
        root.addView(actions);
        root.addView(page, new LinearLayout.LayoutParams(-1, 0, 1));
        dialog.setContentView(root);
        dialog.setOnDismissListener(ignored -> {
            if (douyinBrowser == dialog) douyinBrowser = null;
            root.removeView(page);
            page.stopLoading();
            page.destroy();
            if (!isDestroyed() && web != null) {
                String accountAfter = DouyinCollections.account();
                if (collectionsPage || !accountAfter.equals(accountBefore)) {
                    douyinCollectionSession++;
                    CookieManager.getInstance().flush();
                    notifyDouyinAccountChanged();
                    if (douyinCollections != null) douyinCollections.invalidateSession();
                } else if (!accountAfter.isEmpty()) {
                    web.evaluateJavascript("window.dispatchEvent(new Event('kilikilidouyinbrowseclosed'))", null);
                }
            }
        });
        dialog.show();
        page.loadUrl(url);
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

    private void douyinMediaResult(String request, boolean available, boolean missing) {
        if (isDestroyed()) return;
        web.evaluateJavascript("window.kilikiliDouyinMedia(" + org.json.JSONObject.quote(request)
            + "," + available + "," + missing + ")", null);
    }

    private void cloudResult(String id, String value, String error) {
        runOnUiThread(() -> {
            if (isDestroyed() || web == null) return;
            web.evaluateJavascript("window.kilikiliBaiduResult(" + org.json.JSONObject.quote(id) + ","
                + org.json.JSONObject.quote(value) + "," + org.json.JSONObject.quote(error == null ? "" : error) + ")", null);
        });
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('kilikiliappresume'))", null);
    }

    @Override protected void onDestroy() {
        if (connectivityCallback != null) {
            connectivity.unregisterNetworkCallback(connectivityCallback);
            connectivityCallback = null;
        }
        if (qqMusicAccountDialog != null) qqMusicAccountDialog.dismiss();
        if (douyinLogoutDialog != null) douyinLogoutDialog.dismiss();
        if (douyinBrowser != null) douyinBrowser.dismiss();
        if (douyin != null) douyin.close();
        if (douyinMetadata != null) douyinMetadata.close();
        if (douyinCollections != null) douyinCollections.close();
        if (douyinSearch != null) douyinSearch.close();
        baidu.close();
        cloud.shutdownNow();
        if (picker != null) picker.onReceiveValue(null);
        web.removeJavascriptInterface("KilikiliAndroid");
        web.destroy();
        files.shutdown();
        super.onDestroy();
    }
}
