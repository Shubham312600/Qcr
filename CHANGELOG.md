# Changelog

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
