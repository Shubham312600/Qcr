package com.cliplens.ocr;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorSpace;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

public class ClipLensAppWatcherService extends AccessibilityService {
    private static volatile WeakReference<ClipLensAppWatcherService> activeInstance =
        new WeakReference<>(null);
    private static volatile boolean connected = false;
    private static volatile boolean sessionOverlayActive = false;

    public static boolean isConnected() {
        return connected;
    }

    public static boolean isSessionOverlayActive() {
        return sessionOverlayActive;
    }

    public static void notifyPreferencesChanged() {
        ClipLensAppWatcherService service = activeInstance.get();
        if (service != null) {
            service.syncWithCurrentPreferences();
        }
    }

    public static void stopActiveSession() {
        ClipLensAppWatcherService service = activeInstance.get();
        if (service != null) {
            service.mainHandler.post(() -> {
                service.suppressedForCurrentAppVisit = true;
                service.endWatchedSession(true);
            });
        }
    }

    private Handler mainHandler;
    private WindowManager windowManager;
    private TextRecognizer textRecognizer;

    private View floatingEdgeView;
    private WindowManager.LayoutParams floatingEdgeParams;
    private View captureOverlayView;

    private static final long STOP_DEBOUNCE_MS = 450L;

    private String currentWatchedPackage = null;
    private boolean suppressedForCurrentAppVisit = false;
    private boolean isCapturing = false;
    private int screenHeight = 2400;
    private final Set<String> homeLauncherPackages = new HashSet<>();
    private Runnable pendingStopRunnable = null;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        mainHandler = new Handler(Looper.getMainLooper());
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        textRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        try {
            AccessibilityServiceInfo info = getServiceInfo();
            if (info != null) {
                info.eventTypes |=
                    AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                        | AccessibilityEvent.TYPE_WINDOWS_CHANGED;
                info.flags |=
                    AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
                setServiceInfo(info);
            }
        } catch (Exception ignored) {
            // Keep XML defaults
        }
        refreshHomeLauncherPackages();
        activeInstance = new WeakReference<>(this);
        connected = true;
        ClipLensNativePlugin.notifySessionStateChanged(
            ScreenCaptureService.isRunning() || sessionOverlayActive
        );
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null) return;
        int eventType = event.getEventType();
        if (
            eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED &&
            eventType != AccessibilityEvent.TYPE_WINDOWS_CHANGED
        ) {
            return;
        }

        boolean featureEnabled = ClipLensNativePlugin.isAppTriggerEnabled(this);
        Set<String> watchedPackages = ClipLensNativePlugin.getWatchedPackages(this);

        if (!featureEnabled || watchedPackages.isEmpty()) {
            cancelPendingStop();
            currentWatchedPackage = null;
            suppressedForCurrentAppVisit = false;
            if (sessionOverlayActive || captureOverlayView != null) {
                endWatchedSession(true);
            }
            return;
        }

        // 1. Always inspect currently visible TYPE_APPLICATION windows first.
        // If any watched app is still visible (even underneath the notification shade,
        // screenshot preview, volume bar, keyboard, or floating popup), KEEP the session active.
        String visibleWatchedPkg = findVisibleWatchedApplicationPackage(watchedPackages);
        if (visibleWatchedPkg != null) {
            cancelPendingStop();
            handleWatchedAppForeground(visibleWatchedPkg);
            return;
        }

        // 2. If the notification shade, quick settings, screenshot UI, keyboard, or another
        // system/transient overlay currently owns focus, never stop the session.
        if (isSystemOrTransientWindowActive()) {
            cancelPendingStop();
            return;
        }

        // 3. For TYPE_WINDOWS_CHANGED when no watched app is visible anymore:
        // only schedule a stop if a real non-watched launchable app or Home launcher is ACTIVE.
        if (eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
            String activeAppPkg = findFocusedApplicationPackage();
            if (activeAppPkg != null && shouldStopForForegroundPackage(activeAppPkg, watchedPackages)) {
                scheduleDebouncedStop(watchedPackages);
            }
            return;
        }

        // 4. TYPE_WINDOW_STATE_CHANGED handling: ignore non-application windows (system bars,
        // notification shade, screenshot overlays, keyboards, accessibility overlays).
        if (!isEventFromApplicationWindow(event)) {
            return;
        }

        CharSequence pkgSeq = event.getPackageName();
        if (pkgSeq == null) return;
        String pkg = pkgSeq.toString().trim();
        if (pkg.isEmpty() || isTransientOverlayPackage(pkg)) {
            return;
        }

        if (pkg.equals(getPackageName())) {
            CharSequence clsSeq = event.getClassName();
            String cls = clsSeq != null ? clsSeq.toString() : "";
            if (cls.endsWith("MainActivity")) {
                cancelPendingStop();
                currentWatchedPackage = null;
                suppressedForCurrentAppVisit = false;
                if (sessionOverlayActive || captureOverlayView != null) {
                    endWatchedSession(true);
                }
            }
            return;
        }

        if (watchedPackages.contains(pkg)) {
            cancelPendingStop();
            handleWatchedAppForeground(pkg);
        } else if (shouldStopForForegroundPackage(pkg, watchedPackages)) {
            // Only stop when switching to Home or another real launchable app (debounced)
            scheduleDebouncedStop(watchedPackages);
        }
    }

    private void handleWatchedAppForeground(String pkg) {
        if (!pkg.equals(currentWatchedPackage)) {
            currentWatchedPackage = pkg;
            suppressedForCurrentAppVisit = false;
            if (!ScreenCaptureService.isRunning()) {
                startWatchedSession();
            }
        } else if (
            !suppressedForCurrentAppVisit &&
            !sessionOverlayActive &&
            captureOverlayView == null &&
            !ScreenCaptureService.isRunning()
        ) {
            startWatchedSession();
        }
    }

    private void scheduleDebouncedStop(Set<String> watchedPackages) {
        if (mainHandler == null) return;
        if (!sessionOverlayActive && captureOverlayView == null && currentWatchedPackage == null) {
            return;
        }
        cancelPendingStop();
        pendingStopRunnable = () -> {
            pendingStopRunnable = null;
            // Re-verify before stopping: if the watched app is still visible, or a system
            // shade / screenshot overlay is currently active, keep the session running.
            String stillVisibleWatched = findVisibleWatchedApplicationPackage(watchedPackages);
            if (stillVisibleWatched != null) {
                handleWatchedAppForeground(stillVisibleWatched);
                return;
            }
            if (isSystemOrTransientWindowActive()) {
                return;
            }
            String activeAppPkg = findFocusedApplicationPackage();
            if (activeAppPkg != null && !shouldStopForForegroundPackage(activeAppPkg, watchedPackages)) {
                return;
            }
            currentWatchedPackage = null;
            suppressedForCurrentAppVisit = false;
            if (sessionOverlayActive || captureOverlayView != null) {
                endWatchedSession(true);
            }
        };
        mainHandler.postDelayed(pendingStopRunnable, STOP_DEBOUNCE_MS);
    }

    private void cancelPendingStop() {
        if (mainHandler != null && pendingStopRunnable != null) {
            mainHandler.removeCallbacks(pendingStopRunnable);
            pendingStopRunnable = null;
        }
    }

    private boolean isEventFromApplicationWindow(AccessibilityEvent event) {
        try {
            int windowId = event.getWindowId();
            if (windowId < 0) return true;
            List<AccessibilityWindowInfo> windows = getWindows();
            if (windows == null || windows.isEmpty()) return true;
            for (AccessibilityWindowInfo win : windows) {
                if (win != null && win.getId() == windowId) {
                    return win.getType() == AccessibilityWindowInfo.TYPE_APPLICATION;
                }
            }
        } catch (Exception ignored) {
            // Fallback to package-level filtering
        }
        return true;
    }

    private boolean isSystemOrTransientWindowActive() {
        if (captureOverlayView != null) {
            return true;
        }
        try {
            AccessibilityNodeInfo activeRoot = getRootInActiveWindow();
            if (activeRoot != null && activeRoot.getPackageName() != null) {
                String activePkg = activeRoot.getPackageName().toString().trim();
                if (!activePkg.isEmpty() && isTransientOverlayPackage(activePkg)) {
                    return true;
                }
            }
            List<AccessibilityWindowInfo> windows = getWindows();
            if (windows != null) {
                for (AccessibilityWindowInfo win : windows) {
                    if (win == null) continue;
                    if (!win.isActive() && !win.isFocused()) continue;
                    int type = win.getType();
                    if (
                        type == AccessibilityWindowInfo.TYPE_SYSTEM ||
                        type == AccessibilityWindowInfo.TYPE_INPUT_METHOD ||
                        type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY
                    ) {
                        return true;
                    }
                    AccessibilityNodeInfo root = win.getRoot();
                    if (root != null && root.getPackageName() != null) {
                        String pkg = root.getPackageName().toString().trim();
                        if (!pkg.isEmpty() && isTransientOverlayPackage(pkg)) {
                            return true;
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // Ignore window inspection race
        }
        return false;
    }

    private String findVisibleWatchedApplicationPackage(Set<String> watchedPackages) {
        try {
            List<AccessibilityWindowInfo> windows = getWindows();
            if (windows == null) return null;
            for (AccessibilityWindowInfo win : windows) {
                if (win == null || win.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) {
                    continue;
                }
                AccessibilityNodeInfo root = win.getRoot();
                if (root == null) continue;
                CharSequence pkgSeq = root.getPackageName();
                String pkg = pkgSeq != null ? pkgSeq.toString().trim() : "";
                if (!pkg.isEmpty() && watchedPackages.contains(pkg)) {
                    return pkg;
                }
            }
        } catch (Exception ignored) {
            // Ignore window inspection race
        }
        return null;
    }

    private String findFocusedApplicationPackage() {
        try {
            List<AccessibilityWindowInfo> windows = getWindows();
            if (windows != null) {
                for (AccessibilityWindowInfo win : windows) {
                    if (win == null || win.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) {
                        continue;
                    }
                    if (!win.isActive() && !win.isFocused()) {
                        continue;
                    }
                    AccessibilityNodeInfo root = win.getRoot();
                    if (root != null && root.getPackageName() != null) {
                        return root.getPackageName().toString().trim();
                    }
                }
            }
            AccessibilityNodeInfo activeRoot = getRootInActiveWindow();
            if (activeRoot != null && activeRoot.getPackageName() != null) {
                return activeRoot.getPackageName().toString().trim();
            }
        } catch (Exception ignored) {
            // Ignore window inspection race
        }
        return null;
    }

    private boolean shouldStopForForegroundPackage(String pkg, Set<String> watchedPackages) {
        if (pkg == null || pkg.isEmpty()) return false;
        if (watchedPackages.contains(pkg)) return false;
        if (isTransientOverlayPackage(pkg)) return false;
        if (pkg.equals(getPackageName())) return false;
        // Stop ONLY when user returns to Home screen or switches to another real launchable app
        return isHomeLauncherPackage(pkg) || isLaunchableUserApp(pkg);
    }

    private void refreshHomeLauncherPackages() {
        homeLauncherPackages.clear();
        try {
            PackageManager pm = getPackageManager();
            Intent homeIntent = new Intent(Intent.ACTION_MAIN);
            homeIntent.addCategory(Intent.CATEGORY_HOME);
            List<ResolveInfo> resolved;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                resolved = pm.queryIntentActivities(
                    homeIntent,
                    PackageManager.ResolveInfoFlags.of(0)
                );
            } else {
                resolved = pm.queryIntentActivities(homeIntent, 0);
            }
            if (resolved != null) {
                for (ResolveInfo info : resolved) {
                    if (info != null && info.activityInfo != null && info.activityInfo.packageName != null) {
                        homeLauncherPackages.add(info.activityInfo.packageName);
                    }
                }
            }
        } catch (Exception ignored) {
            // Fallback to launcher name heuristic
        }
    }

    private boolean isHomeLauncherPackage(String pkg) {
        if (homeLauncherPackages.contains(pkg)) return true;
        String lower = pkg.toLowerCase(Locale.ROOT);
        return lower.contains("launcher") || lower.contains("trebuchet");
    }

    private boolean isLaunchableUserApp(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            return pm.getLaunchIntentForPackage(pkg) != null;
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    public void onInterrupt() {
        // Required override
    }

    @Override
    public boolean onUnbind(Intent intent) {
        tearDownAll();
        connected = false;
        activeInstance.clear();
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        tearDownAll();
        connected = false;
        activeInstance.clear();
        if (textRecognizer != null) {
            try {
                textRecognizer.close();
            } catch (Exception ignored) {
                // Ignore
            }
            textRecognizer = null;
        }
        super.onDestroy();
    }

    private void syncWithCurrentPreferences() {
        if (mainHandler == null) return;
        mainHandler.post(() -> {
            boolean enabled = ClipLensNativePlugin.isAppTriggerEnabled(this);
            Set<String> watched = ClipLensNativePlugin.getWatchedPackages(this);
            if (!enabled || currentWatchedPackage == null || !watched.contains(currentWatchedPackage)) {
                cancelPendingStop();
                if (sessionOverlayActive || captureOverlayView != null) {
                    endWatchedSession(true);
                }
            }
        });
    }

    private boolean isTransientOverlayPackage(String pkg) {
        if ("com.android.systemui".equals(pkg) || "android".equals(pkg)) {
            return true;
        }
        String lower = pkg.toLowerCase(Locale.ROOT);
        return lower.contains("systemui")
            || lower.contains("screenshot")
            || lower.contains("smartshot")
            || lower.contains("longshot")
            || lower.contains("screencapture")
            || lower.contains("screenrecorder")
            || lower.contains("upslide")
            || lower.contains("floatingball")
            || lower.contains("smartmultiwindow")
            || lower.contains("sidebar")
            || lower.contains("permissioncontroller")
            || lower.contains("packageinstaller")
            || lower.contains("inputmethod")
            || lower.contains("keyboard")
            || lower.contains("gboard")
            || lower.contains("swiftkey")
            || lower.contains("incallui")
            || lower.contains("globalactions")
            || lower.contains("volume")
            || lower.contains("daemonservice");
    }

    private void startWatchedSession() {
        if (mainHandler == null) return;
        mainHandler.post(() -> {
            if (ScreenCaptureService.isRunning()) return;
            measureScreen();
            showFloatingEdgeHandle();
            sessionOverlayActive = true;
            ClipLensNativePlugin.notifySessionStateChanged(true);
        });
    }

    private void endWatchedSession(boolean notifyJs) {
        if (mainHandler == null) return;
        mainHandler.post(() -> {
            cancelPendingStop();
            boolean wasActive = sessionOverlayActive || floatingEdgeView != null || captureOverlayView != null;
            sessionOverlayActive = false;
            isCapturing = false;
            dismissCaptureOverlay(false);
            removeFloatingEdgeHandle();
            if (notifyJs && wasActive) {
                ClipLensNativePlugin.notifySessionStateChanged(ScreenCaptureService.isRunning());
            }
        });
    }

    private void tearDownAll() {
        cancelPendingStop();
        sessionOverlayActive = false;
        isCapturing = false;
        currentWatchedPackage = null;
        suppressedForCurrentAppVisit = false;
        dismissCaptureOverlay(false);
        removeFloatingEdgeHandle();
        ClipLensNativePlugin.notifySessionStateChanged(ScreenCaptureService.isRunning());
    }

    private void measureScreen() {
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && windowManager != null) {
            WindowMetrics windowMetrics = windowManager.getCurrentWindowMetrics();
            Rect bounds = windowMetrics.getBounds();
            screenHeight = Math.max(1, bounds.height());
        } else {
            screenHeight = Math.max(1, metrics.heightPixels);
        }
    }

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            )
        );
    }

    private void showFloatingEdgeHandle() {
        removeFloatingEdgeHandle();
        if (windowManager == null) return;

        FrameLayout container = new FrameLayout(this);

        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(Color.argb(228, 15, 23, 42));
        float r = dp(16);
        pillBg.setCornerRadii(new float[] { r, r, 0f, 0f, 0f, 0f, r, r });
        pillBg.setStroke(dp(1), Color.argb(140, 96, 165, 250));
        container.setBackground(pillBg);
        container.setElevation(dp(8));

        LinearLayout inner = new LinearLayout(this);
        inner.setOrientation(LinearLayout.VERTICAL);
        inner.setGravity(Gravity.CENTER);
        inner.setPadding(dp(8), dp(12), dp(6), dp(12));

        View accentBar = new View(this);
        GradientDrawable barBg = new GradientDrawable();
        barBg.setColor(Color.parseColor("#3B82F6"));
        barBg.setCornerRadius(dp(3));
        accentBar.setBackground(barBg);
        LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams(dp(4), dp(22));
        inner.addView(accentBar, barLp);

        TextView label = new TextView(this);
        label.setText("OCR");
        label.setTextColor(Color.WHITE);
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        label.setPadding(0, dp(5), 0, 0);
        inner.addView(label);

        container.addView(inner);

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.END;
        params.x = 0;
        params.y = Math.max(dp(120), screenHeight / 3);

        final int touchSlop = ViewConfiguration.get(this).getScaledTouchSlop();
        container.setOnTouchListener(new View.OnTouchListener() {
            private float initialTouchY;
            private int initialParamY;
            private boolean dragged;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        initialTouchY = event.getRawY();
                        initialParamY = params.y;
                        dragged = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float dy = event.getRawY() - initialTouchY;
                        if (Math.abs(dy) > touchSlop) {
                            dragged = true;
                        }
                        if (dragged) {
                            int nextY = Math.round(initialParamY + dy);
                            int minY = dp(60);
                            int maxY = Math.max(minY, screenHeight - dp(140));
                            params.y = Math.max(minY, Math.min(maxY, nextY));
                            try {
                                windowManager.updateViewLayout(container, params);
                            } catch (Exception ignored) {
                                // Ignore layout update race
                            }
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!dragged) {
                            triggerScreenshotAndHighlight();
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });

        floatingEdgeView = container;
        floatingEdgeParams = params;
        try {
            windowManager.addView(floatingEdgeView, floatingEdgeParams);
        } catch (Exception ignored) {
            floatingEdgeView = null;
            floatingEdgeParams = null;
        }
    }

    private void removeFloatingEdgeHandle() {
        if (floatingEdgeView != null && windowManager != null) {
            try {
                windowManager.removeView(floatingEdgeView);
            } catch (Exception ignored) {
                // Already detached
            }
        }
        floatingEdgeView = null;
        floatingEdgeParams = null;
    }

    private void triggerScreenshotAndHighlight() {
        if (isCapturing) return;

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            Toast.makeText(
                this,
                "App auto-capture requires Android 11+. Use Start Session inside ClipLens.",
                Toast.LENGTH_SHORT
            ).show();
            return;
        }

        isCapturing = true;
        if (floatingEdgeView != null) {
            floatingEdgeView.setVisibility(View.INVISIBLE);
        }

        mainHandler.postDelayed(() -> {
            try {
                takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    getMainExecutor(),
                    new TakeScreenshotCallback() {
                        @Override
                        public void onSuccess(ScreenshotResult screenshot) {
                            Bitmap softwareBitmap = null;
                            HardwareBuffer buffer = screenshot.getHardwareBuffer();
                            ColorSpace colorSpace = screenshot.getColorSpace();
                            try {
                                Bitmap wrapped = Bitmap.wrapHardwareBuffer(buffer, colorSpace);
                                if (wrapped != null) {
                                    softwareBitmap = wrapped.copy(Bitmap.Config.ARGB_8888, false);
                                    wrapped.recycle();
                                }
                            } catch (Exception ignored) {
                                softwareBitmap = null;
                            } finally {
                                if (buffer != null) {
                                    buffer.close();
                                }
                            }

                            if (softwareBitmap == null) {
                                isCapturing = false;
                                restoreFloatingEdgeHandle();
                                Toast.makeText(
                                    ClipLensAppWatcherService.this,
                                    "Could not read screen frame — try tapping again",
                                    Toast.LENGTH_SHORT
                                ).show();
                                return;
                            }

                            runOcrAndShowOverlay(softwareBitmap);
                        }

                        @Override
                        public void onFailure(int errorCode) {
                            isCapturing = false;
                            restoreFloatingEdgeHandle();
                            String msg =
                                errorCode == ERROR_TAKE_SCREENSHOT_SECURE_WINDOW
                                    ? "This screen is protected from capture"
                                    : "Could not capture screen right now — try again";
                            Toast.makeText(
                                ClipLensAppWatcherService.this,
                                msg,
                                Toast.LENGTH_SHORT
                            ).show();
                        }
                    }
                );
            } catch (Exception ex) {
                isCapturing = false;
                restoreFloatingEdgeHandle();
                Toast.makeText(
                    this,
                    "Screen capture failed: " + ex.getMessage(),
                    Toast.LENGTH_SHORT
                ).show();
            }
        }, 130);
    }

    private void runOcrAndShowOverlay(Bitmap capturedBitmap) {
        if (textRecognizer == null) {
            capturedBitmap.recycle();
            isCapturing = false;
            restoreFloatingEdgeHandle();
            return;
        }

        InputImage inputImage = InputImage.fromBitmap(capturedBitmap, 0);
        textRecognizer
            .process(inputImage)
            .addOnSuccessListener(visionText -> {
                List<DetectedLine> lines = extractSelectableLines(visionText);
                isCapturing = false;
                if (lines.isEmpty()) {
                    capturedBitmap.recycle();
                    restoreFloatingEdgeHandle();
                    Toast.makeText(this, "No selectable text found on screen", Toast.LENGTH_SHORT).show();
                    return;
                }
                showTextSelectionOverlay(capturedBitmap, lines);
            })
            .addOnFailureListener(err -> {
                capturedBitmap.recycle();
                isCapturing = false;
                restoreFloatingEdgeHandle();
                Toast.makeText(this, "Text scan failed: " + err.getMessage(), Toast.LENGTH_SHORT).show();
            });
    }

    private List<DetectedLine> extractSelectableLines(Text visionText) {
        List<DetectedLine> results = new ArrayList<>();
        if (visionText == null) return results;

        for (Text.TextBlock block : visionText.getTextBlocks()) {
            List<Text.Line> blockLines = block.getLines();
            if (blockLines == null || blockLines.isEmpty()) {
                String fallbackText = block.getText() != null ? block.getText().trim() : "";
                Rect fallbackBox = block.getBoundingBox();
                if (!fallbackText.isEmpty() && fallbackBox != null && fallbackBox.width() > 6 && fallbackBox.height() > 6) {
                    results.add(new DetectedLine(fallbackText, new RectF(fallbackBox)));
                }
                continue;
            }
            for (Text.Line line : blockLines) {
                String text = line.getText() != null ? line.getText().trim() : "";
                Rect box = line.getBoundingBox();
                if (!text.isEmpty() && box != null && box.width() > 6 && box.height() > 6) {
                    results.add(new DetectedLine(text, new RectF(box)));
                }
            }
        }
        return results;
    }

    private void showTextSelectionOverlay(Bitmap screenshot, List<DetectedLine> lines) {
        dismissCaptureOverlay(false);
        if (windowManager == null) {
            screenshot.recycle();
            restoreFloatingEdgeHandle();
            return;
        }

        FrameLayout root = new FrameLayout(this) {
            @Override
            public boolean dispatchKeyEvent(KeyEvent event) {
                if (event.getKeyCode() == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                    dismissCaptureOverlay(true);
                    return true;
                }
                return super.dispatchKeyEvent(event);
            }
        };
        root.setFocusableInTouchMode(true);

        TextHighlightCanvas canvasView = new TextHighlightCanvas(
            this,
            screenshot,
            lines,
            selectedLine -> copyLineAndFinish(selectedLine.text),
            () -> dismissCaptureOverlay(true)
        );
        root.addView(
            canvasView,
            new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        );

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(14), dp(10), dp(14), dp(10));

        GradientDrawable barBg = new GradientDrawable();
        barBg.setColor(Color.argb(232, 15, 23, 42));
        barBg.setCornerRadius(dp(14));
        barBg.setStroke(dp(1), Color.argb(90, 255, 255, 255));
        topBar.setBackground(barBg);

        TextView hintView = new TextView(this);
        hintView.setText(lines.size() + " lines · Tap any block to copy");
        hintView.setTextColor(Color.WHITE);
        hintView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        LinearLayout.LayoutParams hintLp = new LinearLayout.LayoutParams(
            0,
            LinearLayout.LayoutParams.WRAP_CONTENT,
            1f
        );
        topBar.addView(hintView, hintLp);

        TextView appBtn = new TextView(this);
        appBtn.setText("App");
        appBtn.setTextColor(Color.parseColor("#93C5FD"));
        appBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        appBtn.setPadding(dp(10), dp(6), dp(10), dp(6));
        appBtn.setOnClickListener(v -> {
            endWatchedSession(true);
            Intent openUiIntent = new Intent(this, MainActivity.class);
            openUiIntent.putExtra(MainActivity.EXTRA_OPEN_UI, true);
            openUiIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(openUiIntent);
        });
        topBar.addView(appBtn);

        TextView stopBtn = new TextView(this);
        stopBtn.setText("Stop");
        stopBtn.setTextColor(Color.parseColor("#FCA5A5"));
        stopBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        stopBtn.setPadding(dp(10), dp(6), dp(10), dp(6));
        stopBtn.setOnClickListener(v -> {
            suppressedForCurrentAppVisit = true;
            endWatchedSession(true);
        });
        topBar.addView(stopBtn);

        TextView closeBtn = new TextView(this);
        closeBtn.setText("✕");
        closeBtn.setTextColor(Color.WHITE);
        closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        closeBtn.setPadding(dp(10), dp(6), dp(8), dp(6));
        closeBtn.setOnClickListener(v -> dismissCaptureOverlay(true));
        topBar.addView(closeBtn);

        FrameLayout.LayoutParams topBarLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        );
        topBarLp.gravity = Gravity.TOP;
        topBarLp.leftMargin = dp(14);
        topBarLp.rightMargin = dp(14);
        topBarLp.topMargin = dp(44);
        root.addView(topBar, topBarLp);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                int topInset = insets.getInsets(
                    WindowInsets.Type.statusBars() | WindowInsets.Type.displayCutout()
                ).top;
                topBarLp.topMargin = Math.max(dp(16), topInset + dp(10));
                topBar.setLayoutParams(topBarLp);
                return insets;
            });
        }

        WindowManager.LayoutParams overlayParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            overlayParams.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        captureOverlayView = root;
        try {
            windowManager.addView(captureOverlayView, overlayParams);
            root.requestFocus();
        } catch (Exception ex) {
            screenshot.recycle();
            captureOverlayView = null;
            restoreFloatingEdgeHandle();
        }
    }

    private String resolveAppDisplayName(String packageName) {
        if (packageName == null || packageName.isEmpty()) return "Android App";
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(packageName, 0);
            CharSequence label = pm.getApplicationLabel(info);
            if (label != null && label.length() > 0) {
                return label.toString();
            }
        } catch (Exception ignored) {
            // Fall back to package name
        }
        return packageName;
    }

    private void copyLineAndFinish(String text) {
        ClipLensNativePlugin.markSelfClipboardWrite(text);
        ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard != null) {
            ClipData clip = ClipData.newPlainText("ClipLens OCR", text);
            clipboard.setPrimaryClip(clip);
        }

        String appLabel = resolveAppDisplayName(currentWatchedPackage);
        ClipLensNativePlugin.appendAndNotifyClip(
            this,
            "watcher-" + UUID.randomUUID().toString(),
            text,
            appLabel + " (Auto)",
            System.currentTimeMillis()
        );

        String preview = text.length() > 48 ? text.substring(0, 48) + "…" : text;
        Toast.makeText(this, "Copied: " + preview, Toast.LENGTH_SHORT).show();

        if (ClipLensNativePlugin.isAutoStopAfterCopyEnabled(this)) {
            suppressedForCurrentAppVisit = true;
            endWatchedSession(true);
        } else {
            dismissCaptureOverlay(true);
        }
    }

    private void dismissCaptureOverlay(boolean restoreEdgeHandle) {
        if (captureOverlayView != null && windowManager != null) {
            try {
                windowManager.removeView(captureOverlayView);
            } catch (Exception ignored) {
                // Already detached
            }
        }
        captureOverlayView = null;
        if (restoreEdgeHandle) {
            restoreFloatingEdgeHandle();
        }
    }

    private void restoreFloatingEdgeHandle() {
        if (floatingEdgeView != null) {
            floatingEdgeView.setVisibility(View.VISIBLE);
        }
    }

    private static class DetectedLine {
        final String text;
        final RectF sourceBox;

        DetectedLine(String text, RectF sourceBox) {
            this.text = text;
            this.sourceBox = sourceBox;
        }
    }

    private interface OnLineSelectedListener {
        void onLineSelected(DetectedLine line);
    }

    private class TextHighlightCanvas extends View {
        private final Bitmap bitmap;
        private final List<DetectedLine> lines;
        private final OnLineSelectedListener onSelect;
        private final Runnable onDismiss;

        private final Paint scrimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint boxFillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint boxStrokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint pressedFillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint pressedStrokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);

        private int pressedIndex = -1;
        private final float cornerRadius;
        private final float visualPadX;
        private final float visualPadY;
        private final float hitPad;

        TextHighlightCanvas(
            Context context,
            Bitmap bitmap,
            List<DetectedLine> lines,
            OnLineSelectedListener onSelect,
            Runnable onDismiss
        ) {
            super(context);
            this.bitmap = bitmap;
            this.lines = lines;
            this.onSelect = onSelect;
            this.onDismiss = onDismiss;

            this.cornerRadius = dp(8);
            this.visualPadX = dp(5);
            this.visualPadY = dp(4);
            this.hitPad = dp(12);

            scrimPaint.setColor(Color.argb(88, 15, 23, 42));

            boxFillPaint.setStyle(Paint.Style.FILL);
            boxFillPaint.setColor(Color.argb(64, 255, 255, 255));

            boxStrokePaint.setStyle(Paint.Style.STROKE);
            boxStrokePaint.setStrokeWidth(dp(2));
            boxStrokePaint.setColor(Color.argb(230, 96, 165, 250));

            pressedFillPaint.setStyle(Paint.Style.FILL);
            pressedFillPaint.setColor(Color.argb(140, 37, 99, 235));

            pressedStrokePaint.setStyle(Paint.Style.STROKE);
            pressedStrokePaint.setStrokeWidth(dp(2));
            pressedStrokePaint.setColor(Color.WHITE);
        }

        private RectF toViewRect(RectF sourceBox) {
            float sx = (float) getWidth() / Math.max(1, bitmap.getWidth());
            float sy = (float) getHeight() / Math.max(1, bitmap.getHeight());
            return new RectF(
                Math.max(0f, sourceBox.left * sx - visualPadX),
                Math.max(0f, sourceBox.top * sy - visualPadY),
                Math.min(getWidth(), sourceBox.right * sx + visualPadX),
                Math.min(getHeight(), sourceBox.bottom * sy + visualPadY)
            );
        }

        private int findHitIndex(float x, float y) {
            int bestIndex = -1;
            float bestDistSq = Float.MAX_VALUE;

            for (int i = 0; i < lines.size(); i++) {
                RectF r = toViewRect(lines.get(i).sourceBox);
                if (
                    x >= r.left - hitPad &&
                    x <= r.right + hitPad &&
                    y >= r.top - hitPad &&
                    y <= r.bottom + hitPad
                ) {
                    float cx = r.centerX();
                    float cy = r.centerY();
                    float distSq = (x - cx) * (x - cx) + (y - cy) * (y - cy);
                    if (distSq < bestDistSq) {
                        bestDistSq = distSq;
                        bestIndex = i;
                    }
                }
            }
            return bestIndex;
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (!bitmap.isRecycled()) {
                canvas.drawBitmap(bitmap, null, new Rect(0, 0, getWidth(), getHeight()), null);
            }
            canvas.drawRect(0, 0, getWidth(), getHeight(), scrimPaint);

            for (int i = 0; i < lines.size(); i++) {
                RectF r = toViewRect(lines.get(i).sourceBox);
                boolean isPressed = (i == pressedIndex);
                canvas.drawRoundRect(r, cornerRadius, cornerRadius, isPressed ? pressedFillPaint : boxFillPaint);
                canvas.drawRoundRect(r, cornerRadius, cornerRadius, isPressed ? pressedStrokePaint : boxStrokePaint);
            }
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            switch (event.getAction()) {
                case MotionEvent.ACTION_DOWN:
                    pressedIndex = findHitIndex(event.getX(), event.getY());
                    invalidate();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    int moved = findHitIndex(event.getX(), event.getY());
                    if (moved != pressedIndex) {
                        pressedIndex = moved;
                        invalidate();
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    int hit = findHitIndex(event.getX(), event.getY());
                    pressedIndex = -1;
                    invalidate();
                    if (hit >= 0) {
                        onSelect.onLineSelected(lines.get(hit));
                    } else {
                        onDismiss.run();
                    }
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    pressedIndex = -1;
                    invalidate();
                    return true;
                default:
                    return super.onTouchEvent(event);
            }
        }

        @Override
        protected void onDetachedFromWindow() {
            super.onDetachedFromWindow();
            if (!bitmap.isRecycled()) {
                bitmap.recycle();
            }
        }
    }
}
