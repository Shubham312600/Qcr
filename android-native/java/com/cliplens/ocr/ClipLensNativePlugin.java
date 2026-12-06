package com.cliplens.ocr;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "ClipLensNative",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class ClipLensNativePlugin extends Plugin {
    public static final String PREFS_NAME = "cliplens_native_prefs";
    public static final String KEY_PENDING_CLIPS = "pending_clips_json";
    public static final String KEY_AUTO_START = "auto_start_on_launch";
    public static final String KEY_AUTO_STOP_AFTER_COPY = "auto_stop_after_copy";
    public static final String KEY_APP_TRIGGER_ENABLED = "app_trigger_enabled";
    public static final String KEY_WATCHED_PACKAGES = "watched_app_packages_json";

    private static volatile WeakReference<ClipLensNativePlugin> activeInstance =
        new WeakReference<>(null);
    private static volatile String lastSelfWrittenText = "";
    private static volatile long lastSelfWrittenAtMs = 0L;

    private ClipboardManager clipboardManager;
    private ClipboardManager.OnPrimaryClipChangedListener clipboardListener;
    private String lastObservedClipboardText = "";

    public static void markSelfClipboardWrite(String text) {
        lastSelfWrittenText = text != null ? text : "";
        lastSelfWrittenAtMs = System.currentTimeMillis();
    }

    public static boolean isAutoStartEnabled(Context context) {
        if (context == null) return false;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_AUTO_START, false);
    }

    public static boolean isAutoStopAfterCopyEnabled(Context context) {
        if (context == null) return true;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_AUTO_STOP_AFTER_COPY, true);
    }

    public static boolean isAppTriggerEnabled(Context context) {
        if (context == null) return false;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_APP_TRIGGER_ENABLED, false);
    }

    public static Set<String> getWatchedPackages(Context context) {
        Set<String> result = new HashSet<>();
        if (context == null) return result;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_WATCHED_PACKAGES, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String pkg = arr.optString(i, "").trim();
                if (!pkg.isEmpty()) {
                    result.add(pkg);
                }
            }
        } catch (Exception ignored) {
            // Return empty set on malformed prefs
        }
        return result;
    }

    public static boolean isAccessibilityWatcherEnabled(Context context) {
        if (ClipLensAppWatcherService.isConnected()) {
            return true;
        }
        if (context == null) return false;
        try {
            String enabledServices = Settings.Secure.getString(
                context.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            );
            if (enabledServices == null || enabledServices.isEmpty()) {
                return false;
            }
            String fullServiceId =
                context.getPackageName() + "/" + ClipLensAppWatcherService.class.getName();
            String shortServiceId =
                context.getPackageName() + "/.ClipLensAppWatcherService";
            return enabledServices.contains(fullServiceId)
                || enabledServices.contains(shortServiceId);
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        registerClipboardMonitor();
    }

    @Override
    protected void handleOnDestroy() {
        unregisterClipboardMonitor();
        ClipLensNativePlugin current = activeInstance.get();
        if (current == this) {
            activeInstance.clear();
        }
        super.handleOnDestroy();
    }

    private void registerClipboardMonitor() {
        Context context = getContext();
        if (context == null) return;
        try {
            clipboardManager =
                (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboardManager == null) return;
            clipboardListener = () -> {
                try {
                    if (!clipboardManager.hasPrimaryClip()) return;
                    ClipData clip = clipboardManager.getPrimaryClip();
                    if (clip == null || clip.getItemCount() == 0) return;
                    CharSequence raw = clip.getItemAt(0).coerceToText(context);
                    if (raw == null) return;
                    String text = raw.toString();
                    if (text.trim().isEmpty()) return;

                    long now = System.currentTimeMillis();
                    if (
                        text.equals(lastSelfWrittenText) &&
                        (now - lastSelfWrittenAtMs) < 3000L
                    ) {
                        lastObservedClipboardText = text;
                        return;
                    }
                    if (text.equals(lastObservedClipboardText)) {
                        return;
                    }
                    lastObservedClipboardText = text;

                    appendAndNotifyClip(
                        context,
                        "clip-" + now,
                        text,
                        "Android Clipboard",
                        now
                    );
                } catch (Exception ignored) {
                    // Ignore transient clipboard read restrictions on background Android 10+
                }
            };
            clipboardManager.addPrimaryClipChangedListener(clipboardListener);
        } catch (Exception ignored) {
            // Safe fallback if ClipboardManager is unavailable
        }
    }

    private void unregisterClipboardMonitor() {
        if (clipboardManager != null && clipboardListener != null) {
            try {
                clipboardManager.removePrimaryClipChangedListener(clipboardListener);
            } catch (Exception ignored) {
                // Ignore
            }
        }
        clipboardListener = null;
        clipboardManager = null;
    }

    private boolean canDrawOverlays() {
        Context context = getContext();
        if (context == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return Settings.canDrawOverlays(context);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context context = getContext();
        JSObject ret = new JSObject();
        ret.put("hasOverlayPermission", canDrawOverlays());
        ret.put("hasAccessibilityPermission", isAccessibilityWatcherEnabled(context));
        ret.put(
            "isSessionActive",
            ScreenCaptureService.isRunning() || ClipLensAppWatcherService.isSessionOverlayActive()
        );
        ret.put("autoStartOnLaunch", isAutoStartEnabled(context));
        ret.put("autoStopAfterCopy", isAutoStopAfterCopyEnabled(context));
        ret.put("appTriggerEnabled", isAppTriggerEnabled(context));
        call.resolve(ret);
    }

    @PluginMethod
    public void setPreferences(PluginCall call) {
        Context context = getContext();
        boolean autoStart = Boolean.TRUE.equals(call.getBoolean("autoStartOnLaunch", false));
        boolean autoStop = Boolean.TRUE.equals(call.getBoolean("autoStopAfterCopy", true));
        boolean appTrigger = Boolean.TRUE.equals(call.getBoolean("appTriggerEnabled", false));

        JSONArray watchedJson = new JSONArray();
        JSArray incomingPackages = call.getArray("watchedPackages");
        if (incomingPackages != null) {
            for (int i = 0; i < incomingPackages.length(); i++) {
                String pkg = incomingPackages.optString(i, "").trim();
                if (!pkg.isEmpty()) {
                    watchedJson.put(pkg);
                }
            }
        }

        if (context != null) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                .putBoolean(KEY_AUTO_START, autoStart)
                .putBoolean(KEY_AUTO_STOP_AFTER_COPY, autoStop)
                .putBoolean(KEY_APP_TRIGGER_ENABLED, appTrigger)
                .putString(KEY_WATCHED_PACKAGES, watchedJson.toString())
                .apply();
        }

        ClipLensAppWatcherService.notifyPreferencesChanged();

        JSObject ret = new JSObject();
        ret.put("autoStartOnLaunch", autoStart);
        ret.put("autoStopAfterCopy", autoStop);
        ret.put("appTriggerEnabled", appTrigger);
        call.resolve(ret);
    }

    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        Context context = getContext();
        JSArray appsArray = new JSArray();
        if (context != null) {
            try {
                PackageManager pm = context.getPackageManager();
                Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
                mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);

                List<ResolveInfo> resolved;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    resolved = pm.queryIntentActivities(
                        mainIntent,
                        PackageManager.ResolveInfoFlags.of(0)
                    );
                } else {
                    resolved = pm.queryIntentActivities(mainIntent, 0);
                }

                String selfPkg = context.getPackageName();
                Map<String, String> uniqueApps = new HashMap<>();
                for (ResolveInfo info : resolved) {
                    if (info == null || info.activityInfo == null) continue;
                    String pkg = info.activityInfo.packageName;
                    if (pkg == null || pkg.isEmpty() || pkg.equals(selfPkg)) continue;
                    if (uniqueApps.containsKey(pkg)) continue;
                    CharSequence label = info.loadLabel(pm);
                    String appName =
                        label != null && label.length() > 0 ? label.toString().trim() : pkg;
                    uniqueApps.put(pkg, appName);
                }

                List<Map.Entry<String, String>> sorted = new ArrayList<>(uniqueApps.entrySet());
                Collections.sort(
                    sorted,
                    Comparator.comparing(Map.Entry::getValue, String.CASE_INSENSITIVE_ORDER)
                );

                for (Map.Entry<String, String> entry : sorted) {
                    JSObject item = new JSObject();
                    item.put("packageName", entry.getKey());
                    item.put("appName", entry.getValue());
                    appsArray.put(item);
                }
            } catch (Exception ignored) {
                // Return empty list if package query fails
            }
        }

        JSObject ret = new JSObject();
        ret.put("apps", appsArray);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception ex) {
            JSObject ret = new JSObject();
            ret.put("opened", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        if (canDrawOverlays()) {
            JSObject ret = new JSObject();
            ret.put("hasOverlayPermission", true);
            call.resolve(ret);
            return;
        }

        Intent intent = new Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + getContext().getPackageName())
        );
        startActivityForResult(call, intent, "onOverlayPermissionResult");
    }

    @ActivityCallback
    private void onOverlayPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean granted = canDrawOverlays();
        JSObject ret = new JSObject();
        ret.put("hasOverlayPermission", granted);
        call.resolve(ret);
        emitSessionState(
            ScreenCaptureService.isRunning() || ClipLensAppWatcherService.isSessionOverlayActive()
        );
    }

    @PluginMethod
    public void startLiveSession(PluginCall call) {
        if (!canDrawOverlays()) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("message", "Enable Display over other apps permission first so the floating edge button can appear over other apps.");
            call.resolve(ret);
            return;
        }

        if (ScreenCaptureService.isRunning()) {
            JSObject ret = new JSObject();
            ret.put("started", true);
            call.resolve(ret);
            return;
        }

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED &&
            getPermissionState("notifications") != PermissionState.DENIED
        ) {
            requestPermissionForAlias("notifications", call, "onNotificationPermissionResult");
            return;
        }

        launchMediaProjectionPrompt(call);
    }

    @PermissionCallback
    private void onNotificationPermissionResult(PluginCall call) {
        launchMediaProjectionPrompt(call);
    }

    private void launchMediaProjectionPrompt(PluginCall call) {
        MediaProjectionManager projectionManager =
            (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (projectionManager == null) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("message", "MediaProjection is unavailable on this device.");
            call.resolve(ret);
            return;
        }

        Intent captureIntent = projectionManager.createScreenCaptureIntent();
        startActivityForResult(call, captureIntent, "onScreenCaptureResult");
    }

    @ActivityCallback
    private void onScreenCaptureResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("message", "Screen capture permission was cancelled.");
            call.resolve(ret);
            return;
        }

        Intent serviceIntent = new Intent(getContext(), ScreenCaptureService.class);
        serviceIntent.setAction(ScreenCaptureService.ACTION_START);
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.getResultCode());
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.getData());

        try {
            ContextCompat.startForegroundService(getContext(), serviceIntent);
            JSObject ret = new JSObject();
            ret.put("started", true);
            call.resolve(ret);

            Activity activity = getActivity();
            if (activity != null) {
                activity.moveTaskToBack(true);
            }
        } catch (Exception ex) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("message", "Could not start screen capture service: " + ex.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void stopLiveSession(PluginCall call) {
        Intent stopIntent = new Intent(getContext(), ScreenCaptureService.class);
        getContext().stopService(stopIntent);
        ClipLensAppWatcherService.stopActiveSession();

        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void drainCapturedClips(PluginCall call) {
        JSArray clipsArray = new JSArray();
        Context context = getContext();
        if (context != null) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(KEY_PENDING_CLIPS, "[]");
            prefs.edit().putString(KEY_PENDING_CLIPS, "[]").apply();
            try {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject obj = arr.optJSONObject(i);
                    if (obj != null) {
                        JSObject item = new JSObject();
                        item.put("id", obj.optString("id"));
                        item.put("text", obj.optString("text"));
                        item.put("sourceLabel", obj.optString("sourceLabel", "Android Screen"));
                        item.put("createdAt", obj.optLong("createdAt", System.currentTimeMillis()));
                        clipsArray.put(item);
                    }
                }
            } catch (Exception ignored) {
                // Ignore malformed stored clip queue
            }
        }

        JSObject ret = new JSObject();
        ret.put("clips", clipsArray);
        call.resolve(ret);
    }

    private void emitSessionState(boolean active) {
        JSObject data = new JSObject();
        data.put("isSessionActive", active);
        data.put("hasOverlayPermission", canDrawOverlays());
        data.put("hasAccessibilityPermission", isAccessibilityWatcherEnabled(getContext()));
        notifyListeners("sessionStateChanged", data);
    }

    public static void notifySessionStateChanged(boolean active) {
        ClipLensNativePlugin instance = activeInstance.get();
        if (instance != null) {
            instance.emitSessionState(active);
        }
    }

    public static void appendAndNotifyClip(Context context, String id, String text, String sourceLabel, long createdAt) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            JSONArray existing = new JSONArray(prefs.getString(KEY_PENDING_CLIPS, "[]"));
            JSONObject clipObj = new JSONObject();
            clipObj.put("id", id);
            clipObj.put("text", text);
            clipObj.put("sourceLabel", sourceLabel);
            clipObj.put("createdAt", createdAt);
            existing.put(clipObj);

            while (existing.length() > 50) {
                existing.remove(0);
            }
            prefs.edit().putString(KEY_PENDING_CLIPS, existing.toString()).apply();

            ClipLensNativePlugin instance = activeInstance.get();
            if (instance != null) {
                JSObject payload = new JSObject();
                payload.put("id", id);
                payload.put("text", text);
                payload.put("sourceLabel", sourceLabel);
                payload.put("createdAt", createdAt);
                instance.notifyListeners("clipCaptured", payload);
            }
        } catch (Exception ignored) {
            // Safe fallback: text is already in Android ClipboardManager
        }
    }
}
