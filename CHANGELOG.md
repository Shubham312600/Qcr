# Changelog

## Latest Release

### OS 15–Style Screen Text Extraction & Android 15 Fixes
- **Native Android 15 Live Screen Session**: Added a Capacitor `ClipLensNative` plugin and Android 14/15 `MediaProjection` foreground service so live screen capture works directly inside the Android APK over YouTube and any other app.
- **Floating Edge Handle & Instant Full-Line Tap-to-Copy**: Tap the draggable floating edge tab over any app to freeze the screen, highlight every detected text line with bundled Google ML Kit OCR, tap once to copy the complete line/block to your clipboard, and immediately dismiss the overlay.
- **Web Tap-to-Copy Mode**: Upgraded the Capture Stage with automatic full-line/block highlights (`Tap Block` default alongside `Drag Crop`) so a single tap copies the full line immediately and dismisses the highlight overlay.
- **Android 15 Safe-Area Fix**: Added native `WindowInsetsCompat` padding and CSS `safe-area-inset` handling so the top status bar never overlaps the app header.

## v1.0.1

### Fixes & Release Automation
- Fixed Android SDK setup on GitHub Actions by using the runner's preinstalled Android SDK directly.
- Added automatic patch version incrementing (`v1.0.1`, `v1.0.2`, `v1.0.3`, ...) on every push, stamping matching `versionName` and `versionCode` directly into each built Android APK.

## v1.0.0

### Highlights
- **Android APK Build**: Packaged with Capacitor so you can download `cliplens-v*.apk` directly from GitHub Releases and install it on Android devices.
- **Live Screen & Tab Capture Session**: Share any browser tab or desktop window (such as YouTube videos, slides, or terminals) and drag a selection box over on-screen text to run client-side OCR. Capture automatically turns off when the shared tab or window closes.
- **Instant Clipboard Auto-Copy & History**: Extracted text copies automatically to your clipboard and is stored locally in a searchable, filterable Clipboard History with pinning and `.txt` export.
- **App Session Profiles**: Built-in presets for YouTube Video, Slides & Meetings, and Code & Terminal, plus custom app profiles with configurable text cleanup modes, OCR language selection, and background-tab auto-pause.
- **Screenshot Upload, Paste & Built-In Samples**: Supports `Ctrl+V` clipboard image pasting, drag-and-drop image uploads, dark-mode auto-inversion for higher OCR accuracy, and built-in sample frames.
