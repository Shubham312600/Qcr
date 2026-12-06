# ClipLens — On-Screen OCR & Clipboard Workspace

ClipLens is a cross-platform OCR workspace (Web + Android APK) for extracting text from shared tabs, paused videos (such as YouTube tutorials), presentations, terminals, and screenshots directly into your clipboard.

## Features
- **Live Screen Session with Auto-Off (Web)**: Attach to any browser tab or desktop window via the Screen Capture API, freeze moving frames, drag to select any region, and stop OCR automatically when the shared window closes.
- **Screenshot & Photo OCR (Web + Android APK)**: Upload or paste screenshots, drag a selection box over any text, and auto-copy extracted text to your clipboard.
- **Client-Side OCR (`tesseract.js`)**: Runs locally with automatic dark-mode contrast inversion and multi-language support.
- **Clipboard History**: Search, filter by app profile, pin important clips, re-copy with one click, or export history to `.txt`.
- **App Session Profiles**: Customize per-app auto-copy, text cleanup (`Preserve Lines`, `Single Line`, `Compact Lines`), and background-tab pause behavior.

## Local Development

```bash
npm install
npm run dev
```

## Building the Android APK Locally

Requires Node.js 22+, Java 21, and the Android SDK:

```bash
npm install
npm run build
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```

The installable APK is generated at `android/app/build/outputs/apk/debug/app-debug.apk`.

## Automated GitHub Releases (APK + Web)

Pushing to `main` (or pushing a `v*` tag / running **Publish GitHub Release** in the GitHub Actions tab) automatically runs tests, builds the web app and Android APK via Capacitor, and publishes `cliplens-v<version>.apk` and `cliplens-v<version>-web.zip` to the GitHub **Releases** section.
