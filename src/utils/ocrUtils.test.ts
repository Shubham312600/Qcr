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

  // Default profile cannot be deleted
  const afterProtectedDelete = deleteProfileById(updated, 'youtube');
  assert.equal(afterProtectedDelete.length, updated.length);

  // Custom profile can be deleted
  const afterCustomDelete = deleteProfileById(updated, custom.id);
  assert.equal(afterCustomDelete.length, DEFAULT_APP_PROFILES.length);
});
