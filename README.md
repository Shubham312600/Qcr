# ClipLens — On-Screen OCR & Clipboard Workspace

ClipLens is a browser-based OCR workspace for extracting text from shared tabs, paused videos (such as YouTube tutorials), presentations, terminals, and pasted screenshots directly into your clipboard.

## Features
- **Live Screen Session with Auto-Off**: Attach to any browser tab or desktop window via the Screen Capture API, freeze moving frames, drag to select any region, and stop OCR automatically when the shared window closes.
- **Client-Side OCR (`tesseract.js`)**: Runs locally in the browser with automatic dark-mode contrast inversion and multi-language support.
- **Clipboard History**: Search, filter by app profile, pin important clips, re-copy with one click, or export history to `.txt`.
- **App Session Profiles**: Customize per-app auto-copy, text cleanup (`Preserve Lines`, `Single Line`, `Compact Lines`), and background-tab pause behavior.

## Local Development

```bash
npm install
npm run dev
```

## Build & Test

```bash
npx --yes tsx --test src/utils/ocrUtils.test.ts
npm run lint
npm run build
```

## GitHub Releases

Pushing this repository to `main` (or pushing a `v*` tag / running the **Publish GitHub Release** workflow in the GitHub Actions tab) automatically runs tests, builds the production bundle, packages `cliplens-v<version>.zip`, and publishes the release to the GitHub **Releases** section.
