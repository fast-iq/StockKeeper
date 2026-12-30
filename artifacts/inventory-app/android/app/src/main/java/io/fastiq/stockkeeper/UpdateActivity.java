package io.fastiq.stockkeeper;

import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

/**
 * Capacitor host activity + TVOnline-style silent update check: once per day,
 * on app start, GitHub releases/latest is compared with the installed
 * versionName; a newer release raises a native "download & install" dialog.
 */
public class UpdateActivity extends BridgeActivity {

    private static final String PREFS = "stockkeeper_update";
    private static final String KEY_LAST_CHECK_MS = "lastCheckMs";
    private static final long CHECK_INTERVAL_MS = 24L * 60L * 60L * 1000L;

    /** Survives rotation/config changes so the check runs once per process. */
    private static boolean checkInFlightOrDone = false;

    /**
     * Back / right-swipe gesture: go back through the SPA history while the
     * WebView has one (the app mirrors screens and filters into the URL, so
     * history.goBack() restores the previous screen); on the first screen the
     * first press only warns, a second press within 2 s exits the app.
     * Capacitor 9 core has no back handling of its own — without this callback
     * the gesture finishes the activity straight away.
     */
    private final OnBackPressedCallback backCallback =
            new OnBackPressedCallback(true) {
                private long lastBackAtMs = 0L;

                @Override
                public void handleOnBackPressed() {
                    WebView webView = getBridge() == null ? null : getBridge().getWebView();
                    if (webView != null && webView.canGoBack()) {
                        webView.goBack();
                        return;
                    }
                    long now = System.currentTimeMillis();
                    if (now - lastBackAtMs <= 2000L) {
                        finish();
                        return;
                    }
                    lastBackAtMs = now;
                    Toast.makeText(
                                    UpdateActivity.this,
                                    R.string.back_again_to_exit,
                                    Toast.LENGTH_SHORT)
                            .show();
                }
            };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, backCallback);
        if (checkInFlightOrDone) {
            return;
        }
        checkInFlightOrDone = true;
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        long lastCheck = prefs.getLong(KEY_LAST_CHECK_MS, 0L);
        if (System.currentTimeMillis() - lastCheck < CHECK_INTERVAL_MS) {
            return;
        }
        prefs.edit().putLong(KEY_LAST_CHECK_MS, System.currentTimeMillis()).apply();
        new Thread(() -> {
            UpdateChecker.Info info = UpdateChecker.check(this);
            if (info != null) {
                runOnUiThread(() -> {
                    if (!isFinishing()) {
                        showUpdateDialog(info);
                    }
                });
            }
        }, "update-check").start();
    }

    private void showUpdateDialog(UpdateChecker.Info info) {
        new AlertDialog.Builder(this)
                .setTitle(getString(R.string.update_available, info.version))
                .setMessage(info.notes == null || info.notes.trim().isEmpty()
                        ? getString(R.string.update_no_notes)
                        : info.notes)
                .setPositiveButton(R.string.update_download, (dialog, which) -> {
                    if (info.apkUrl != null && !info.apkUrl.trim().isEmpty()) {
                        UpdateInstaller.start(this, info.apkUrl, info.pageUrl);
                    } else if (!info.pageUrl.isEmpty()) {
                        try {
                            startActivity(new Intent(
                                    Intent.ACTION_VIEW, Uri.parse(info.pageUrl)));
                        } catch (Exception ignored) {
                            // no browser — nothing else to do
                        }
                    }
                })
                .setNegativeButton(R.string.update_later, null)
                .show();
    }
}
