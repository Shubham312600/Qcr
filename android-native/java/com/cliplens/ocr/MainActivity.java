package com.cliplens.ocr;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static final String EXTRA_OPEN_UI = "com.cliplens.ocr.EXTRA_OPEN_UI";

    private ActivityResultLauncher<Intent> instantCaptureLauncher;
    private boolean isLaunchingAutoCapture = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register custom Capacitor plugin BEFORE super.onCreate()
        registerPlugin(ClipLensNativePlugin.class);
        super.onCreate(savedInstanceState);

        instantCaptureLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                isLaunchingAutoCapture = false;
                if (
                    result != null &&
                    result.getResultCode() == Activity.RESULT_OK &&
                    result.getData() != null
                ) {
                    Intent serviceIntent = new Intent(this, ScreenCaptureService.class);
                    serviceIntent.setAction(ScreenCaptureService.ACTION_START);
                    serviceIntent.putExtra(
                        ScreenCaptureService.EXTRA_RESULT_CODE,
                        result.getResultCode()
                    );
                    serviceIntent.putExtra(
                        ScreenCaptureService.EXTRA_RESULT_DATA,
                        result.getData()
                    );
                    try {
                        ContextCompat.startForegroundService(this, serviceIntent);
                        // Skip the app interface immediately once live capture starts
                        moveTaskToBack(true);
                    } catch (Exception ignored) {
                        // Fall back to showing ClipLens UI
                    }
                }
            }
        );

        // Ensure Android 15 edge-to-edge never overlaps the app header or navigation controls
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);

        View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            contentRoot.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }

        // Instant auto-start on cold launch if enabled in settings
        maybeTriggerInstantAutoStart(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // Instant auto-start on warm launcher re-open (singleTask) unless UI was explicitly requested
        maybeTriggerInstantAutoStart(intent);
    }

    private void maybeTriggerInstantAutoStart(Intent launchIntent) {
        if (launchIntent != null && launchIntent.getBooleanExtra(EXTRA_OPEN_UI, false)) {
            return;
        }
        if (!ClipLensNativePlugin.isAutoStartEnabled(this)) {
            return;
        }
        if (ScreenCaptureService.isRunning() || isLaunchingAutoCapture) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            return;
        }

        MediaProjectionManager manager =
            (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (manager == null || instantCaptureLauncher == null) {
            return;
        }

        isLaunchingAutoCapture = true;
        instantCaptureLauncher.launch(manager.createScreenCaptureIntent());
    }
}
