package com.cliplens.ocr;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public class ScreenCaptureService extends Service {
    public static final String ACTION_START = "com.cliplens.ocr.ACTION_START_CAPTURE";
    public static final String ACTION_STOP = "com.cliplens.ocr.ACTION_STOP_CAPTURE";
    public static final String EXTRA_RESULT_CODE = "extra_result_code";
    public static final String EXTRA_RESULT_DATA = "extra_result_data";

    private static final String CHANNEL_ID = "cliplens_capture_channel";
    private static final int NOTIFICATION_ID = 4201;

    private static volatile boolean running = false;

    public static boolean isRunning() {
        return running;
    }

    private Handler mainHandler;
    private WindowManager windowManager;
    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private TextRecognizer textRecognizer;

    private View floatingEdgeView;
    private WindowManager.LayoutParams floatingEdgeParams;
    private View captureOverlayView;

    private Bitmap lastFrameBitmap;
    private boolean isCapturing = false;
    private int screenWidth = 1080;
    private int screenHeight = 2400;
    private int screenDensity = 420;

    private final MediaProjection.Callback projectionCallback = new MediaProjection.Callback() {
        @Override
        public void onStop() {
            mainHandler.post(() -> {
                tearDownAll();
                stopSelf();
            });
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        mainHandler = new Handler(Looper.getMainLooper());
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        textRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            tearDownAll();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
            Intent resultData = getResultDataExtra(intent);
            if (resultData == null) {
                stopSelf();
                return START_NOT_STICKY;
            }

            // CRITICAL Android 14/15 requirement: startForeground with MEDIA_PROJECTION type
            // MUST happen BEFORE calling getMediaProjection().
            createNotificationChannel();
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }

            boolean initialized = setupMediaProjection(resultCode, resultData);
            if (!initialized) {
                tearDownAll();
                stopSelf();
                return START_NOT_STICKY;
            }

            running = true;
            showFloatingEdgeHandle();
            ClipLensNativePlugin.notifySessionStateChanged(true);
            Toast.makeText(
                this,
                "ClipLens edge button active — tap it on any app to copy text",
                Toast.LENGTH_SHORT
            ).show();
        }

        return START_NOT_STICKY;
    }

    @SuppressWarnings("deprecation")
    private Intent getResultDataExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent.class);
        }
        return intent.getParcelableExtra(EXTRA_RESULT_DATA);
    }

    private void measureScreen() {
        DisplayMetrics metrics = getResources().getDisplayMetrics();
        screenDensity = metrics.densityDpi;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && windowManager != null) {
            WindowMetrics windowMetrics = windowManager.getCurrentWindowMetrics();
            Rect bounds = windowMetrics.getBounds();
            screenWidth = Math.max(1, bounds.width());
            screenHeight = Math.max(1, bounds.height());
        } else {
            screenWidth = Math.max(1, metrics.widthPixels);
            screenHeight = Math.max(1, metrics.heightPixels);
        }
    }

    private boolean setupMediaProjection(int resultCode, Intent resultData) {
        try {
            tearDownProjectionOnly();
            measureScreen();

            MediaProjectionManager manager =
                (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (manager == null) return false;

            mediaProjection = manager.getMediaProjection(resultCode, resultData);
            if (mediaProjection == null) return false;

            // CRITICAL Android 14/15 requirement: registerCallback BEFORE createVirtualDisplay()
            mediaProjection.registerCallback(projectionCallback, mainHandler);

            imageReader = ImageReader.newInstance(
                screenWidth,
                screenHeight,
                PixelFormat.RGBA_8888,
                2
            );

            virtualDisplay = mediaProjection.createVirtualDisplay(
                "ClipLensCapture",
                screenWidth,
                screenHeight,
                screenDensity,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                mainHandler
            );
            return virtualDisplay != null;
        } catch (Exception ex) {
            Toast.makeText(this, "Screen capture error: " + ex.getMessage(), Toast.LENGTH_LONG).show();
            return false;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "ClipLens Screen Extraction",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps the ClipLens floating text extraction handle active over other apps.");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.putExtra(MainActivity.EXTRA_OPEN_UI, true);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, ScreenCaptureService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_crop)
            .setContentTitle("ClipLens Live OCR Active")
            .setContentText("Tap the floating edge tab on any app to copy text")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop Session", stopPending)
            .build();
    }

    private int getOverlayWindowType() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        }
        @SuppressWarnings("deprecation")
        int legacyType = WindowManager.LayoutParams.TYPE_PHONE;
        return legacyType;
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
            getOverlayWindowType(),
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
                            triggerCaptureAndHighlight();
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
        } catch (Exception ex) {
            Toast.makeText(this, "Overlay permission required: " + ex.getMessage(), Toast.LENGTH_LONG).show();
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

    private void triggerCaptureAndHighlight() {
        if (isCapturing || imageReader == null) return;
        isCapturing = true;

        // Hide the floating edge handle briefly so it does not obscure screen text
        if (floatingEdgeView != null) {
            floatingEdgeView.setVisibility(View.INVISIBLE);
        }

        mainHandler.postDelayed(() -> captureFrameWithRetry(0), 140);
    }

    private void captureFrameWithRetry(int attempt) {
        Bitmap frame = acquireFrameBitmap();
        if (frame == null && attempt < 3) {
            mainHandler.postDelayed(() -> captureFrameWithRetry(attempt + 1), 80);
            return;
        }

        if (frame == null && lastFrameBitmap != null && !lastFrameBitmap.isRecycled()) {
            frame = lastFrameBitmap.copy(Bitmap.Config.ARGB_8888, false);
        }

        if (frame == null) {
            isCapturing = false;
            restoreFloatingEdgeHandle();
            Toast.makeText(this, "Could not capture screen frame yet — try tapping again", Toast.LENGTH_SHORT).show();
            return;
        }

        final Bitmap capturedBitmap = frame;
        if (lastFrameBitmap != null && !lastFrameBitmap.isRecycled()) {
            lastFrameBitmap.recycle();
        }
        lastFrameBitmap = capturedBitmap.copy(Bitmap.Config.ARGB_8888, false);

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

    private Bitmap acquireFrameBitmap() {
        if (imageReader == null) return null;
        Image image = null;
        try {
            image = imageReader.acquireLatestImage();
            if (image == null) return null;

            int width = image.getWidth();
            int height = image.getHeight();
            Image.Plane[] planes = image.getPlanes();
            if (planes == null || planes.length == 0) return null;

            ByteBuffer buffer = planes[0].getBuffer();
            int pixelStride = planes[0].getPixelStride();
            int rowStride = planes[0].getRowStride();
            int rowPadding = rowStride - pixelStride * width;

            Bitmap padded = Bitmap.createBitmap(
                width + rowPadding / pixelStride,
                height,
                Bitmap.Config.ARGB_8888
            );
            padded.copyPixelsFromBuffer(buffer);
            Bitmap cropped = Bitmap.createBitmap(padded, 0, 0, width, height);
            if (cropped != padded) {
                padded.recycle();
            }
            return cropped;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (image != null) {
                image.close();
            }
        }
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

            // Keep every complete line intact (never split into individual letters/fragments)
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

        TextHighlightCanvas canvasView = new TextHighlightCanvas(this, screenshot, lines, selectedLine -> {
            copyLineAndDismiss(selectedLine.text);
        }, () -> dismissCaptureOverlay(true));
        root.addView(
            canvasView,
            new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        );

        // Compact floating top control bar (status-bar aware)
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
            dismissCaptureOverlay(true);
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
            tearDownAll();
            stopSelf();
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
            getOverlayWindowType(),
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

    private void copyLineAndDismiss(String text) {
        ClipLensNativePlugin.markSelfClipboardWrite(text);
        ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard != null) {
            ClipData clip = ClipData.newPlainText("ClipLens OCR", text);
            clipboard.setPrimaryClip(clip);
        }

        ClipLensNativePlugin.appendAndNotifyClip(
            this,
            "native-" + UUID.randomUUID().toString(),
            text,
            "Android Live Screen",
            System.currentTimeMillis()
        );

        String preview = text.length() > 48 ? text.substring(0, 48) + "…" : text;
        boolean autoStop = ClipLensNativePlugin.isAutoStopAfterCopyEnabled(this);

        if (autoStop) {
            Toast.makeText(this, "Copied: " + preview, Toast.LENGTH_SHORT).show();
            // Automatically end the capture session and turn off the floating edge button
            tearDownAll();
            stopSelf();
        } else {
            Toast.makeText(this, "Copied: " + preview, Toast.LENGTH_SHORT).show();
            // Dismiss overlay immediately after 1-tap copy and keep floating edge handle ready
            dismissCaptureOverlay(true);
        }
    }

    private void dismissCaptureOverlay(boolean restoreEdgeHandle) {
        if (captureOverlayView != null && windowManager != null) {
            try {
                windowManager.removeView(captureOverlayView);
            } catch (Exception ignored) {
                // Already removed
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

    private void tearDownProjectionOnly() {
        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (Exception ignored) {
                // Ignore
            }
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try {
                imageReader.close();
            } catch (Exception ignored) {
                // Ignore
            }
            imageReader = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.unregisterCallback(projectionCallback);
                mediaProjection.stop();
            } catch (Exception ignored) {
                // Ignore
            }
            mediaProjection = null;
        }
    }

    private void tearDownAll() {
        boolean wasRunning = running;
        running = false;
        isCapturing = false;
        dismissCaptureOverlay(false);
        removeFloatingEdgeHandle();
        tearDownProjectionOnly();
        if (lastFrameBitmap != null && !lastFrameBitmap.isRecycled()) {
            lastFrameBitmap.recycle();
            lastFrameBitmap = null;
        }
        if (wasRunning) {
            ClipLensNativePlugin.notifySessionStateChanged(false);
        }
    }

    @Override
    public void onDestroy() {
        tearDownAll();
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
