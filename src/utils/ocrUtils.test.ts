import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSelectionValid,
  mapDisplayRectToSourcePixels,
  normalizeDragRect,
} from './selectionMath';
import {
  countWords,
  createClipItem,
  filterClips,
  formatExtractedText,
  prependClipWithDedupe,
} from './ocrFormatting';
import {
  createCustomProfile,
  DEFAULT_APP_PROFILES,
  deleteProfileById,
  updateProfileById,
} from './profiles';
import { findRegionAtPoint, normalizeOcrBoxesToRegions } from './textRegions';
import {
  addWatchedApp,
  DEFAULT_SESSION_SETTINGS,
  getEnabledWatchedPackages,
  normalizeSessionSettings,
  removeWatchedApp,
  shouldAutoStopSessionAfterCopy,
  toggleWatchedApp,
} from './sessionSettings';

test('normalizeDragRect handles reverse drag and clamps within bounds', () => {
  const rect = normalizeDragRect(420, 310, -25, 50, { width: 400, height: 300 });
  assert.deepEqual(rect, { x: 0, y: 50, width: 400, height: 250 });
});

test('isSelectionValid enforces minimum 12px dimension threshold', () => {
  assert.equal(isSelectionValid(null), false);
  assert.equal(isSelectionValid({ x: 10, y: 10, width: 11, height: 50 }), false);
  assert.equal(isSelectionValid({ x: 10, y: 10, width: 12, height: 12 }), true);
});

test('mapDisplayRectToSourcePixels scales accurately to native image resolution', () => {
  const scaled = mapDisplayRectToSourcePixels(
    { x: 100, y: 50, width: 200, height: 100 },
    { width: 640, height: 360 },
    { width: 1920, height: 1080 }
  );
  assert.deepEqual(scaled, { x: 300, y: 150, width: 600, height: 300 });
});

test('formatExtractedText applies preserve-lines, single-line, and trimmed modes', () => {
  const raw = '  const port = 3000;   \r\n\r\n\r\n  npm run dev  \n';
  assert.equal(
    formatExtractedText(raw, 'preserve-lines'),
    'const port = 3000;\n\n  npm run dev'
  );
  assert.equal(
    formatExtractedText(raw, 'single-line'),
    'const port = 3000; npm run dev'
  );
  assert.equal(
    formatExtractedText(raw, 'trimmed'),
    'const port = 3000;\nnpm run dev'
  );
});

test('countWords handles empty and multi-whitespace strings', () => {
  assert.equal(countWords('   '), 0);
  assert.equal(countWords('hello   world\nfrom  ocr'), 4);
});

test('prependClipWithDedupe avoids duplicate consecutive clips and respects pinned retention', () => {
  const first = createClipItem({
    id: 'c1',
    rawText: 'npm install tesseract.js',
    cleanupMode: 'trimmed',
    sourceLabel: 'YouTube Frame',
    profileId: 'youtube',
    profileName: 'YouTube Video',
    confidence: 94.6,
    createdAt: 1000,
  });

  const duplicate = createClipItem({
    id: 'c2',
    rawText: 'npm install tesseract.js',
    cleanupMode: 'trimmed',
    sourceLabel: 'YouTube Frame',
    profileId: 'youtube',
    profileName: 'YouTube Video',
    confidence: 96.2,
    createdAt: 2000,
  });

  const list1 = prependClipWithDedupe([], first);
  const list2 = prependClipWithDedupe(list1, duplicate);
  assert.equal(list2.length, 1);
  assert.equal(list2[0].createdAt, 2000);
  assert.equal(list2[0].confidence, 96);
});

test('filterClips filters by query, profileId, and pinnedOnly and sorts pinned first', () => {
  const clipA = {
    ...createClipItem({
      id: 'a',
      rawText: 'React useEffect cleanup pattern',
      cleanupMode: 'trimmed',
      sourceLabel: 'YouTube Tutorial',
      profileId: 'youtube',
      profileName: 'YouTube Video',
      confidence: 92,
      createdAt: 1000,
    }),
    pinned: true,
  };
  const clipB = createClipItem({
    id: 'b',
    rawText: 'Quarterly revenue grew 18 percent',
    cleanupMode: 'single-line',
    sourceLabel: 'Q4 Slides',
    profileId: 'slides',
    profileName: 'Slides & Meetings',
    confidence: 89,
    createdAt: 3000,
  });

  const all = filterClips([clipB, clipA], {
    query: '',
    profileId: 'all',
    pinnedOnly: false,
  });
  assert.equal(all[0].id, 'a');

  const slideOnly = filterClips([clipA, clipB], {
    query: 'revenue',
    profileId: 'slides',
    pinnedOnly: false,
  });
  assert.equal(slideOnly.length, 1);
  assert.equal(slideOnly[0].id, 'b');

  const pinnedOnly = filterClips([clipA, clipB], {
    query: '',
    profileId: 'all',
    pinnedOnly: true,
  });
  assert.equal(pinnedOnly.length, 1);
  assert.equal(pinnedOnly[0].id, 'a');
});

test('profile helpers create, update, and protect default profiles from deletion', () => {
  assert.equal(
    createCustomProfile({
      name: '   ',
      targetHint: '',
      cleanupMode: 'trimmed',
      language: 'eng',
      autoCopyToClipboard: true,
      pauseWhenTabHidden: true,
    }),
    null
  );

  const custom = createCustomProfile({
    name: 'PDF Reader',
    targetHint: 'Academic papers',
    cleanupMode: 'single-line',
    language: 'eng',
    autoCopyToClipboard: false,
    pauseWhenTabHidden: true,
  });
  assert.ok(custom);
  assert.equal(custom.name, 'PDF Reader');

  const withCustom = [...DEFAULT_APP_PROFILES, custom];
  const updated = updateProfileById(withCustom, custom.id, {
    autoCopyToClipboard: true,
  });
  assert.equal(
    updated.find((p) => p.id === custom.id)?.autoCopyToClipboard,
    true
  );

  const afterProtectedDelete = deleteProfileById(updated, 'youtube');
  assert.equal(afterProtectedDelete.length, updated.length);

  const afterCustomDelete = deleteProfileById(updated, custom.id);
  assert.equal(afterCustomDelete.length, DEFAULT_APP_PROFILES.length);
});

test('normalizeOcrBoxesToRegions normalizes coordinates, filters low-confidence noise, and sorts in reading order', () => {
  const regions = normalizeOcrBoxesToRegions(
    [
      { text: 'Second Line', confidence: 91, x0: 100, y0: 400, x1: 500, y1: 450, level: 'line' },
      { text: 'Noise Artifact', confidence: 12, x0: 10, y0: 10, x1: 60, y1: 30, level: 'line' },
      { text: 'First   Line', confidence: 96, x0: 100, y0: 100, x1: 600, y1: 160, level: 'line' },
      { text: '   ', confidence: 99, x0: 10, y0: 20, x1: 100, y1: 50, level: 'line' },
    ],
    { width: 1000, height: 1000 }
  );

  assert.equal(regions.length, 2);
  assert.equal(regions[0].text, 'First Line');
  assert.equal(regions[1].text, 'Second Line');
  assert.ok(regions[0].x >= 0 && regions[0].x < 0.1);
  assert.ok(regions[0].width > 0.5);
});

test('findRegionAtPoint selects the enclosing full-line region and favors smaller overlapping box', () => {
  const regions = normalizeOcrBoxesToRegions(
    [
      { text: 'Outer Container Block', confidence: 90, x0: 50, y0: 50, x1: 800, y1: 300, level: 'block' },
      { text: 'Exact Line Title', confidence: 95, x0: 100, y0: 100, x1: 400, y1: 150, level: 'line' },
    ],
    { width: 1000, height: 1000 },
    { paddingX: 0, paddingY: 0 }
  );

  const insideInner = findRegionAtPoint(regions, 0.25, 0.125);
  assert.equal(insideInner?.text, 'Exact Line Title');

  const outsideAll = findRegionAtPoint(regions, 0.95, 0.95);
  assert.equal(outsideAll, null);
});

test('normalizeSessionSettings applies safe defaults and preserves valid booleans', () => {
  assert.deepEqual(normalizeSessionSettings(null), DEFAULT_SESSION_SETTINGS);
  assert.deepEqual(normalizeSessionSettings({ autoStartOnLaunch: true }), {
    autoStartOnLaunch: true,
    autoStopAfterCopy: true,
    appTriggerEnabled: false,
    watchedApps: [],
  });
  assert.deepEqual(
    normalizeSessionSettings({
      autoStartOnLaunch: true,
      autoStopAfterCopy: false,
      appTriggerEnabled: true,
      watchedApps: [
        { packageName: 'com.google.android.youtube', appName: 'YouTube', enabled: true },
        { packageName: 'com.google.android.youtube', appName: 'Duplicate', enabled: false },
      ],
    }),
    {
      autoStartOnLaunch: true,
      autoStopAfterCopy: false,
      appTriggerEnabled: true,
      watchedApps: [
        { packageName: 'com.google.android.youtube', appName: 'YouTube', enabled: true },
      ],
    }
  );
});

test('watched-app helpers add, toggle, filter, and remove target apps cleanly', () => {
  const list1 = addWatchedApp([], {
    packageName: 'com.google.android.youtube',
    appName: 'YouTube',
  });
  const list2 = addWatchedApp(list1, {
    packageName: 'com.android.chrome',
    appName: 'Chrome',
  });
  assert.equal(list2.length, 2);

  const toggled = toggleWatchedApp(list2, 'com.android.chrome');
  assert.deepEqual(
    getEnabledWatchedPackages({
      ...DEFAULT_SESSION_SETTINGS,
      appTriggerEnabled: true,
      watchedApps: toggled,
    }),
    ['com.google.android.youtube']
  );
  assert.deepEqual(
    getEnabledWatchedPackages({
      ...DEFAULT_SESSION_SETTINGS,
      appTriggerEnabled: false,
      watchedApps: toggled,
    }),
    []
  );

  const removed = removeWatchedApp(toggled, 'com.google.android.youtube');
  assert.equal(removed.length, 1);
  assert.equal(removed[0].packageName, 'com.android.chrome');
});

test('shouldAutoStopSessionAfterCopy triggers only for live sessions when enabled', () => {
  assert.equal(
    shouldAutoStopSessionAfterCopy(
      { ...DEFAULT_SESSION_SETTINGS, autoStopAfterCopy: true },
      'screen'
    ),
    true
  );
  assert.equal(
    shouldAutoStopSessionAfterCopy(
      { ...DEFAULT_SESSION_SETTINGS, autoStopAfterCopy: true },
      'native-android'
    ),
    true
  );
  assert.equal(
    shouldAutoStopSessionAfterCopy(
      { ...DEFAULT_SESSION_SETTINGS, autoStopAfterCopy: true },
      'sample'
    ),
    false
  );
  assert.equal(
    shouldAutoStopSessionAfterCopy(
      { ...DEFAULT_SESSION_SETTINGS, autoStopAfterCopy: false },
      'screen'
    ),
    false
  );
});
