package io.fastiq.stockkeeper;

import android.content.Context;
import android.content.pm.PackageInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * In-app update check against GitHub releases — the TVOnline pattern:
 * releases/latest carries a versioned tag (v1.2.3 …) with the debug APK as an
 * asset; the app compares it with its own versionName.
 */
final class UpdateChecker {

    static final class Info {
        final String version;
        final String pageUrl;
        final String notes;
        final String apkUrl;

        Info(String version, String pageUrl, String notes, String apkUrl) {
            this.version = version;
            this.pageUrl = pageUrl;
            this.notes = notes;
            this.apkUrl = apkUrl;
        }
    }

    private static final String RELEASES_URL =
            "https://api.github.com/repos/fast-iq/StockKeeper/releases/latest";
    private static final int TIMEOUT_MS = 10_000;

    private UpdateChecker() {}

    /** @return newer release info, or null when up to date / unreachable. */
    static Info check(Context context) {
        String json = fetchLatestRelease();
        if (json == null) {
            return null;
        }
        Info info = parseRelease(json);
        if (info == null) {
            return null;
        }
        return isNewerVersion(info.version, currentVersion(context)) ? info : null;
    }

    static String currentVersion(Context context) {
        try {
            PackageInfo info = context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0);
            return info.versionName == null ? "0" : info.versionName;
        } catch (Exception e) {
            return "0";
        }
    }

    private static String fetchLatestRelease() {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(RELEASES_URL).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            connection.setRequestProperty("User-Agent", "StockKeeper-app");
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    body.append(line);
                }
            }
            return body.toString();
        } catch (Exception e) {
            return null;
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    static Info parseRelease(String json) {
        try {
            JSONObject object = new JSONObject(json);
            String tag = normalizeVersion(object.optString("tag_name", ""));
            if (tag.isEmpty()) {
                return null;
            }
            String apkUrl = null;
            JSONArray assets = object.optJSONArray("assets");
            if (assets != null) {
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject asset = assets.optJSONObject(i);
                    if (asset == null) {
                        continue;
                    }
                    String downloadUrl = asset.optString("browser_download_url", "");
                    if (downloadUrl.toLowerCase().endsWith(".apk")) {
                        apkUrl = downloadUrl;
                        break;
                    }
                }
            }
            return new Info(
                    tag,
                    object.optString("html_url", ""),
                    object.optString("body", ""),
                    apkUrl);
        } catch (Exception e) {
            return null;
        }
    }

    static String normalizeVersion(String tag) {
        String value = tag.trim();
        if (value.startsWith("v") || value.startsWith("V")) {
            value = value.substring(1);
        }
        return value;
    }

    static boolean isNewerVersion(String latest, String current) {
        String[] a = normalizeVersion(latest).split("\\.");
        String[] b = normalizeVersion(current).split("\\.");
        int size = Math.max(a.length, b.length);
        for (int i = 0; i < size; i++) {
            int x = i < a.length ? parseIntSafe(a[i]) : 0;
            int y = i < b.length ? parseIntSafe(b[i]) : 0;
            if (x != y) {
                return x > y;
            }
        }
        return false;
    }

    private static int parseIntSafe(String value) {
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }
}
