package com.cliplens.ocr;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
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

    private static volatile WeakReference<ClipLensNativePlugin> activeInstance =
        new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        ClipLensNativePlugin current = activeInstance.get();
        if (current == this) {
            activeInstance.clear();
        }
        super.handleOnDestroy();
    }

    private boolean canDrawOverlays() {
        Context context = getContext();
        if (context == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        return Settings.canDrawOverlays(context);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("hasOverlayPermission", canDrawOverlays());
        ret.put("isSessionActive", ScreenCaptureService.isRunning());
        call.resolve(ret);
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
        emitSessionState(ScreenCaptureService.isRunning());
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

        // Request POST_NOTIFICATIONS on Android 13+ once so the ongoing Stop notification is visible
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
        // Continue to MediaProjection prompt regardless of notification choice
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

            // Move ClipLens to background so the user can immediately extract text in any app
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

            // Keep queue bounded to last 50 offline captures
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
