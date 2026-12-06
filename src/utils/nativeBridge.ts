import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { NativeCapturedClip, NativeOverlayStatus } from '../types/ocr';

interface ClipLensNativePlugin {
  getStatus(): Promise<{
    hasOverlayPermission: boolean;
    isSessionActive: boolean;
  }>;
  requestOverlayPermission(): Promise<{
    hasOverlayPermission: boolean;
  }>;
  startLiveSession(): Promise<{
    started: boolean;
    message?: string;
  }>;
  stopLiveSession(): Promise<{
    stopped: boolean;
  }>;
  drainCapturedClips(): Promise<{
    clips: NativeCapturedClip[];
  }>;
  addListener(
    eventName: 'sessionStateChanged',
    listenerFunc: (data: { isSessionActive: boolean; hasOverlayPermission: boolean }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'clipCaptured',
    listenerFunc: (clip: NativeCapturedClip) => void
  ): Promise<PluginListenerHandle>;
}

const ClipLensNative = registerPlugin<ClipLensNativePlugin>('ClipLensNative');

export function isAndroidNativeApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function getNativeOverlayStatus(): Promise<NativeOverlayStatus> {
  if (!isAndroidNativeApp()) {
    return {
      supported: false,
      hasOverlayPermission: false,
      isSessionActive: false,
    };
  }

  try {
    const status = await ClipLensNative.getStatus();
    return {
      supported: true,
      hasOverlayPermission: Boolean(status.hasOverlayPermission),
      isSessionActive: Boolean(status.isSessionActive),
    };
  } catch {
    return {
      supported: false,
      hasOverlayPermission: false,
      isSessionActive: false,
    };
  }
}

export async function requestNativeOverlayPermission(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const res = await ClipLensNative.requestOverlayPermission();
    return Boolean(res.hasOverlayPermission);
  } catch {
    return false;
  }
}

export async function startNativeAndroidSession(): Promise<{
  started: boolean;
  message?: string;
}> {
  if (!isAndroidNativeApp()) {
    return { started: false, message: 'Native Android capture requires the Android APK.' };
  }
  try {
    return await ClipLensNative.startLiveSession();
  } catch (err) {
    return {
      started: false,
      message: err instanceof Error ? err.message : 'Could not start Android screen capture.',
    };
  }
}

export async function stopNativeAndroidSession(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const res = await ClipLensNative.stopLiveSession();
    return Boolean(res.stopped);
  } catch {
    return false;
  }
}

export async function drainNativeAndroidClips(): Promise<NativeCapturedClip[]> {
  if (!isAndroidNativeApp()) return [];
  try {
    const res = await ClipLensNative.drainCapturedClips();
    return Array.isArray(res.clips) ? res.clips : [];
  } catch {
    return [];
  }
}

export async function subscribeNativeAndroidEvents(handlers: {
  onSessionChange: (data: { isSessionActive: boolean; hasOverlayPermission: boolean }) => void;
  onClipCaptured: (clip: NativeCapturedClip) => void;
}): Promise<() => void> {
  if (!isAndroidNativeApp()) {
    return () => {};
  }

  const handles: PluginListenerHandle[] = [];
  try {
    handles.push(
      await ClipLensNative.addListener('sessionStateChanged', handlers.onSessionChange)
    );
    handles.push(
      await ClipLensNative.addListener('clipCaptured', handlers.onClipCaptured)
    );
  } catch {
    // Ignore if plugin is unavailable in web preview
  }

  return () => {
    handles.forEach((h) => {
      void h.remove();
    });
  };
}
