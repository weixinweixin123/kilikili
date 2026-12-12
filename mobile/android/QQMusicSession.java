package local.shengban.kilikili;

import android.webkit.CookieManager;
import android.webkit.ValueCallback;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class QQMusicSession {
    private static final String[] DOMAINS = {"y.qq.com", "c.y.qq.com", "u.y.qq.com", "i.y.qq.com"};
    private static final String[] IDENTITIES = {"uin", "p_uin", "wxuin"};
    private static final String[] SESSION_KEYS = {"qqmusic_key", "qm_keyst", "musickey"};
    final String id;

    private QQMusicSession(String id) { this.id = id; }

    static List<Map<String, String>> loginCookies() {
        CookieManager cookies = CookieManager.getInstance();
        List<Map<String, String>> snapshot = new ArrayList<>();
        for (String domain : DOMAINS) {
            snapshot.add(sessionCookies(cookies.getCookie("https://" + domain + "/")));
        }
        return snapshot;
    }

    static QQMusicSession current() {
        CookieManager cookies = CookieManager.getInstance();
        for (String domain : DOMAINS) {
            Map<String, String> values = sessionCookies(cookies.getCookie("https://" + domain + "/"));
            boolean signedIn = false;
            for (String key : SESSION_KEYS) signedIn |= values.containsKey(key);
            if (!signedIn) continue;
            for (String identity : IDENTITIES) {
                String candidate = values.getOrDefault(identity, "").replaceFirst("^o?0*", "");
                if (candidate.matches("[1-9][0-9]{0,17}")) return new QQMusicSession(candidate);
            }
        }
        return new QQMusicSession("");
    }

    static QQMusicSession require(String expected) throws IOException {
        QQMusicSession session = current();
        if (session.id.isEmpty() || !session.id.equals(expected)) throw new IOException("QQ Music account changed");
        return session;
    }

    static void logout(ValueCallback<Boolean> completed) {
        CookieManager cookies = CookieManager.getInstance();
        List<String[]> expirations = new ArrayList<>();
        for (String domain : DOMAINS) {
            String url = "https://" + domain + "/";
            Map<String, String> values = sessionCookies(cookies.getCookie(url));
            for (String key : SESSION_KEYS) {
                if (!values.containsKey(key)) continue;
                String expired = key + "=; Max-Age=0; Path=/; Secure";
                expirations.add(new String[]{url, expired});
                expirations.add(new String[]{url, expired + "; Domain=" + domain});
                expirations.add(new String[]{url, expired + "; Domain=qq.com"});
            }
        }
        int[] remaining = {expirations.size()};
        if (remaining[0] == 0) {
            completed.onReceiveValue(true);
            return;
        }
        for (String[] expiration : expirations) {
            cookies.setCookie(expiration[0], expiration[1], ignored -> {
                if (--remaining[0] != 0) return;
                cookies.flush();
                completed.onReceiveValue(current().id.isEmpty());
            });
        }
    }

    void verify() throws IOException {
        if (!id.equals(current().id)) throw new IOException("QQ Music account changed");
    }

    void authenticate(HttpURLConnection connection) throws IOException {
        if (id.isEmpty()) return;
        String host = connection.getURL().getHost();
        if (!"https".equals(connection.getURL().getProtocol()) || !("c.y.qq.com".equals(host) || "u.y.qq.com".equals(host))) {
            throw new IOException("Invalid QQ Music session destination");
        }
        verify();
        Map<String, String> values = sessionCookies(CookieManager.getInstance().getCookie(connection.getURL().toString()));
        StringBuilder header = new StringBuilder();
        for (Map.Entry<String, String> cookie : values.entrySet()) {
            if (header.length() > 0) header.append("; ");
            header.append(cookie.getKey()).append('=').append(cookie.getValue());
        }
        if (header.length() > 0) connection.setRequestProperty("Cookie", header.toString());
    }

    private static Map<String, String> sessionCookies(String header) {
        Map<String, String> values = new LinkedHashMap<>();
        if (header == null) return values;
        for (String cookie : header.split(";")) {
            String[] pair = cookie.trim().split("=", 2);
            if (pair.length != 2 || !pair[1].matches("[!-~]{1,4096}")) continue;
            if (pair[0].matches("uin|p_uin|wxuin|qqmusic_key|qm_keyst|musickey|login_type|tmeLoginType")) {
                values.putIfAbsent(pair[0], pair[1]);
            }
        }
        return values;
    }
}
