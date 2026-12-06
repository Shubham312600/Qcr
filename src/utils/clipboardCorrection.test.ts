import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectClipboardDistortion,
  MAX_CORRECTION_INPUT_CHARS,
} from './distortionDetector';
import {
  containsProhibitedSymbolFixes,
  isConversationalOrQuestioning,
  sanitizeAiCorrectionResponse,
} from './correctionValidator';
import { computeCorrectionDiff } from './textDiff';
import {
  analyzeAndCorrectClipboardText,
  clearCorrectionCache,
} from './correctionClient';

// 1. Normal English text (already correct -> no API call)
test('normal English text does not trigger unnecessary AI correction', () => {
  const res = detectClipboardDistortion(
    'The committee reviewed the quarterly financial summary and approved the release schedule.'
  );
  assert.equal(res.needsAiCorrection, false);
  assert.equal(res.signals.length, 0);
});

// 2. Distorted English text
test('distorted English text with OCR confusions triggers AI correction', () => {
  const res = detectClipboardDistortion(
    'Th1s d0cument has rnissing spaces and vvords frorn a scanned page.'
  );
  assert.equal(res.needsAiCorrection, true);
  assert.ok(res.signals.length >= 2);
});

// 3. Court names and legal terminology
test('court names and legal terminology with O/0 and l/I confusion are detected', () => {
  const court = detectClipboardDistortion('C0URT 0F lNDlA');
  assert.equal(court.needsAiCorrection, true);

  const supreme = detectClipboardDistortion(
    'IN THE SUPR3ME C0URT OF lNDlA — ClVlL APPELLATE JURISDICTION'
  );
  assert.equal(supreme.needsAiCorrection, true);

  const cleanCourt = detectClipboardDistortion(
    'IN THE SUPREME COURT OF INDIA — CIVIL APPELLATE JURISDICTION'
  );
  assert.equal(cleanCourt.needsAiCorrection, false);
});

// 4. Case numbers and petition numbers
test('distorted petition and case numbers are detected while clean ones are skipped', () => {
  const distorted = detectClipboardDistortion('Petiti0n N0. 1O5/2O26');
  assert.equal(distorted.needsAiCorrection, true);

  const distortedCriminal = detectClipboardDistortion('Cr1. Appeal N0. 4O2/2O25');
  assert.equal(distortedCriminal.needsAiCorrection, true);

  const clean = detectClipboardDistortion('Petition No. 105/2026');
  assert.equal(clean.needsAiCorrection, false);

  const cleanWrit = detectClipboardDistortion('W.P.(C) No. 402/2026');
  assert.equal(cleanWrit.needsAiCorrection, false);
});

// 5. Dates and numerical references
test('dates and amounts with O/l/S/B inside numbers are detected while clean numbers are skipped', () => {
  const badDate = detectClipboardDistortion('Order dated 12/O4/2O26 for Rs. 5O,OOO/-');
  assert.equal(badDate.needsAiCorrection, true);

  const cleanDate = detectClipboardDistortion('Order dated 12/04/2026 for Rs. 50,000/-');
  assert.equal(cleanDate.needsAiCorrection, false);
});

// 6. OCR-extracted PDF text (broken words, stray spaces, ligatures)
test('OCR-extracted PDF text with broken words and unusual spacing is detected', () => {
  const pdf = detectClipboardDistortion(
    'The   goverrnment  departrnent  issued  P etition  notice , dated 04/05/2026.'
  );
  assert.equal(pdf.needsAiCorrection, true);
});

// 7. Mixed alphabets and numbers (S/5, B/8, l/1, O/0) & safe technical tokens
test('mixed alphabet-number distortions are detected without false-positiving on safe tokens', () => {
  assert.equal(detectClipboardDistortion('5tate 8ank of lndia').needsAiCorrection, true);
  assert.equal(detectClipboardDistortion('Release v2.4 uses UTF-8 and HTTP/2 in 1080p.').needsAiCorrection, false);
  assert.equal(detectClipboardDistortion('https://example.com/v2/case-105').needsAiCorrection, false);
});

// 8. Hindi and English mixed text
test('Hindi-English mixed text preserves Devanagari and flags only actual distortion', () => {
  const cleanMixed = detectClipboardDistortion(
    'भारत का सर्वोच्च न्यायालय — Petition No. 105/2026 दिनांक 12/04/2026'
  );
  assert.equal(cleanMixed.needsAiCorrection, false);

  const distortedMixed = detectClipboardDistortion(
    'भारत का सर्वोच्च न्यायालय — Petiti0n N0. 1O5/2O26 दिनांक 12/O4/2O26'
  );
  assert.equal(distortedMixed.needsAiCorrection, true);
});

// 9. Strict no symbol-based fixes rule (Section 4)
test('validator blocks synthetic replacement symbols while preserving original punctuation', () => {
  assert.equal(containsProhibitedSymbolFixes('C0URT 0F lNDlA', 'COURT OF INDIA'), false);
  assert.equal(containsProhibitedSymbolFixes('C0URT 0F lNDlA', 'C*URT OF INDIA'), true);
  assert.equal(containsProhibitedSymbolFixes('Petiti0n N0. 1O5/2O26', 'Petiti?n No. 105/2026'), true);
  assert.equal(containsProhibitedSymbolFixes('Petiti0n N0. 1O5/2O26', 'Petition [No.] 105/2026'), true);
  assert.equal(containsProhibitedSymbolFixes('Petiti0n N0. 1O5/2O26', 'Petition N# 105/2026'), true);
  assert.equal(containsProhibitedSymbolFixes('Petiti0n N0. 1O5/2O26', 'Petition_No. 105/2026'), true);

  // Legitimate punctuation already present in original MUST remain allowed
  assert.equal(
    containsProhibitedSymbolFixes('Ref #105: [Petiti0n] (2O26)?', 'Ref #105: [Petition] (2026)?'),
    false
  );

  const blocked = sanitizeAiCorrectionResponse('C0URT 0F lNDlA', {
    hasDistortion: true,
    correctedText: 'C*URT OF INDIA',
    confidence: 'high',
  });
  assert.equal(blocked.correctedText, 'C0URT 0F lNDlA');
  assert.equal(blocked.hasChanges, false);
  assert.equal(blocked.rejectedReason, 'prohibited_symbol_fix_blocked');
});

// 10. Non-conversational & no-questions enforcement (Section 6)
test('validator rejects conversational replies or clarifying questions', () => {
  assert.equal(
    isConversationalOrQuestioning(
      'Petiti0n N0. 1O5/2O26',
      'Could you clarify whether this is a legal petition?'
    ),
    true
  );
  assert.equal(
    isConversationalOrQuestioning(
      'Petiti0n N0. 1O5/2O26',
      'Here is the corrected text: Petition No. 105/2026'
    ),
    true
  );

  const sanitized = sanitizeAiCorrectionResponse('Petiti0n N0. 1O5/2O26', {
    hasDistortion: true,
    correctedText: 'Sure, here is the corrected text: Petition No. 105/2026',
    confidence: 'high',
  });
  assert.equal(sanitized.correctedText, 'Petiti0n N0. 1O5/2O26');
  assert.equal(sanitized.hasChanges, false);
  assert.equal(sanitized.rejectedReason, 'conversational_output_blocked');
});

// 11. Confidence-based preservation (Section 8) & valid high-confidence fix
test('validator applies high/medium confidence fixes and preserves original on low confidence', () => {
  const high = sanitizeAiCorrectionResponse('Petiti0n N0. 1O5/2O26', {
    hasDistortion: true,
    correctedText: 'Petition No. 105/2026',
    confidence: 'high',
  });
  assert.equal(high.correctedText, 'Petition No. 105/2026');
  assert.equal(high.hasChanges, true);
  assert.equal(high.confidence, 'high');

  const low = sanitizeAiCorrectionResponse('AmbiguousRef X1O9', {
    hasDistortion: true,
    correctedText: 'AmbiguousRef X109',
    confidence: 'low',
  });
  assert.equal(low.correctedText, 'AmbiguousRef X1O9');
  assert.equal(low.hasChanges, false);
  assert.equal(low.confidence, 'low');
});

// 12. Long clipboard content & diff highlighting
test('long clipboard content is bounded safely and diff highlights exact fixed tokens', () => {
  const hugeDistorted = 'C0URT 0F lNDlA '.repeat(900);
  assert.ok(hugeDistorted.length > MAX_CORRECTION_INPUT_CHARS);
  const detected = detectClipboardDistortion(hugeDistorted);
  assert.equal(detected.tooLongForAi, true);

  const segments = computeCorrectionDiff(
    'Petiti0n N0. 1O5/2O26 filed in C0URT',
    'Petition No. 105/2026 filed in COURT'
  );
  const changedWords = segments.filter((s) => s.changed).map((s) => s.text.trim());
  assert.ok(changedWords.some((w) => w.includes('Petition')));
  assert.ok(changedWords.some((w) => w.includes('COURT')));
  assert.equal(
    segments.map((s) => s.text).join(''),
    'Petition No. 105/2026 filed in COURT'
  );
});

// 13. Client orchestrator: clean text skips fetch, API failure / offline preserves original
test('client orchestrator skips network for clean text and handles API failure gracefully', async () => {
  clearCorrectionCache();
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({
        status: 'completed',
        correctedText: 'Petition No. 105/2026',
        hasChanges: true,
        confidence: 'high',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    // Already-correct text must make ZERO fetch calls
    const clean = await analyzeAndCorrectClipboardText('Petition No. 105/2026');
    assert.equal(clean.status, 'no_distortion');
    assert.equal(fetchCalls, 0);

    // Distorted text calls API once and caches subsequent identical call
    const fixed1 = await analyzeAndCorrectClipboardText('Petiti0n N0. 1O5/2O26');
    assert.equal(fixed1.status, 'completed');
    assert.equal(fixed1.correctedText, 'Petition No. 105/2026');
    assert.equal(fetchCalls, 1);

    const fixed2 = await analyzeAndCorrectClipboardText('Petiti0n N0. 1O5/2O26');
    assert.equal(fixed2.status, 'completed');
    assert.equal(fetchCalls, 1);

    // API failure scenario preserves original text with unavailable status
    globalThis.fetch = (async () => {
      throw new Error('Network disconnected');
    }) as typeof fetch;

    const failed = await analyzeAndCorrectClipboardText('C0URT 0F lNDlA', {
      forceRefresh: true,
    });
    assert.equal(failed.status, 'unavailable');
    assert.equal(failed.correctedText, 'C0URT 0F lNDlA');
    assert.equal(failed.hasChanges, false);
  } finally {
    globalThis.fetch = originalFetch;
    clearCorrectionCache();
  }
});
