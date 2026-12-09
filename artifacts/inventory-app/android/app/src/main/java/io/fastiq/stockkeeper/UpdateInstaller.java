package io.fastiq.stockkeeper;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Downloads the release APK into the app cache and launches the system
 * installer (FileProvider URI). Mirrors TVOnline's UpdateInstaller: the old
 * behaviour (open the release page in a browser) left the user with a manual
 * file-manager install step.
 */
final class UpdateInstaller {

    private UpdateInstaller() {}

    /** Must be called from the UI thread; [apkUrl] is the asset download URL. */
    static void start(Activity activity, String apkUrl, String fallbackUrl) {
        Toast.makeText(activity, R.string.update_downloading, Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            File file;
            try {
                file = downloadToCache(activity, apkUrl);
            } catch (Exception e) {
                file = null;
            }
            final File apk = file;
            activity.runOnUiThread(() -> {
                if (activity.isFinishing()) {
                    return;
                }
                if (apk == null) {
                    Toast.makeText(activity, R.string.update_failed, Toast.LENGTH_LONG).show();
                    return;
                }
                launchInstaller(activity, apk, fallbackUrl);
            });
        }).start();
    }

    private static void launchInstaller(Activity activity, File apk, String fallbackUrl) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !activity.getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(activity, R.string.update_grant_install, Toast.LENGTH_LONG).show();
            try {
                activity.startActivity(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (ActivityNotFoundException e) {
                openBrowser(activity, fallbackUrl);
            }
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(
                    activity, activity.getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
        } catch (Exception e) {
            openBrowser(activity, fallbackUrl);
        }
    }

    private static void openBrowser(Activity activity, String url) {
        if (url == null || url.trim().isEmpty()) {
            Toast.makeText(activity, R.string.update_failed, Toast.LENGTH_LONG).show();
            return;
        }
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(activity, R.string.update_failed, Toast.LENGTH_LONG).show();
        }
    }

    private static File downloadToCache(Context context, String url) throws Exception {
        File target = new File(context.getCacheDir(), "stockkeeper-update.apk");
        // Replacing a previous partial/stale download.
        if (target.exists() && !target.delete()) {
            throw new IllegalStateException("cannot replace previous download");
        }
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setInstanceFollowRedirects(true);
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(60_000);
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                throw new IllegalStateException("HTTP " + connection.getResponseCode());
            }
            try (InputStream in = connection.getInputStream();
                 FileOutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
            }
            return target;
        } catch (Exception e) {
            if (target.exists() && !target.delete()) {
                // best effort
                target.deleteOnExit();
            }
            throw e;
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }
}
