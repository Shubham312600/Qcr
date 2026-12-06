import type { ClipCorrectionState, CorrectionConfidence } from '../types/ocr';
import {
  detectClipboardDistortion,
  MAX_CORRECTION_INPUT_CHARS,
} from './distortionDetector';
import { sanitizeAiCorrectionResponse } from './correctionValidator';

const CACHE_STORAGE_KEY = 'cliplens.correctionCache.v1';
const MAX_CACHE_ENTRIES = 80;
const REQUEST_TIMEOUT_MS = 14_000;

interface CachedCorrectionEntry {
  status: 'completed' | 'no_distortion';
  correctedText: string;
  confidence?: CorrectionConfidence;
  hasChanges: boolean;
  signals?: string[];
  checkedAt: number;
}

const memoryCache = new Map<string, CachedCorrectionEntry>();
const inFlightRequests = new Map<string, Promise<ClipCorrectionState>>();

let storageHydrated = false;

function hydrateCacheOnce(): void {
  if (storageHydrated || typeof window === 'undefined') return;
  storageHydrated = true;
  try {
    const raw = window.sessionStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Array<[string, CachedCorrectionEntry]>;
    if (!Array.isArray(parsed)) return;
    for (const [key, entry] of parsed.slice(0, MAX_CACHE_ENTRIES)) {
      if (typeof key === 'string' && entry && typeof entry.correctedText === 'string') {
        memoryCache.set(key, entry);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

function persistCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Array.from(memoryCache.entries()).slice(-MAX_CACHE_ENTRIES);
    window.sessionStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

function setCachedCorrection(key: string, entry: CachedCorrectionEntry): void {
  hydrateCacheOnce();
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  }
  memoryCache.set(key, entry);
  while (memoryCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    memoryCache.delete(oldestKey);
  }
  persistCache();
}

export function getCachedCorrection(text: string): CachedCorrectionEntry | null {
  hydrateCacheOnce();
  const hit = memoryCache.get(text);
  if (!hit) return null;
  // Refresh LRU order
  memoryCache.delete(text);
  memoryCache.set(text, hit);
  return hit;
}

export function clearCorrectionCache(): void {
  memoryCache.clear();
  inFlightRequests.clear();
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(CACHE_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}

function resolveApiUrl(pathname: string): string {
  const configuredBase =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
      : '';
  return configuredBase ? `${configuredBase}${pathname}` : pathname;
}

export interface AnalyzeClipboardOptions {
  contextHint?: string;
  forceRefresh?: boolean;
  onStatusChange?: (state: ClipCorrectionState) => void;
  signal?: AbortSignal;
}

/**
 * Runs the silent automatic Detect -> Analyse -> Correct pipeline.
 * - Uses local checks first; clean text never triggers a network call.
 * - Deduplicates identical in-flight requests and caches completed results.
 * - Handles offline state, timeouts, rate limits, and model unavailability cleanly.
 */
export async function analyzeAndCorrectClipboardText(
  rawText: string,
  options: AnalyzeClipboardOptions = {}
): Promise<ClipCorrectionState> {
  const originalText = rawText;
  const trimmed = originalText.trim();

  if (!trimmed) {
    return {
      status: 'no_distortion',
      originalText,
      correctedText: originalText,
      hasChanges: false,
      checkedAt: Date.now(),
    };
  }

  // 1. Check cache first (unless forceRefresh requested)
  if (!options.forceRefresh) {
    const cached = getCachedCorrection(originalText);
    if (cached) {
      const state: ClipCorrectionState = {
        status: cached.status,
        originalText,
        correctedText: cached.correctedText,
        confidence: cached.confidence,
        signals: cached.signals,
        hasChanges: cached.hasChanges,
        checkedAt: cached.checkedAt,
      };
      options.onStatusChange?.(state);
      return state;
    }
  }

  // 2. Emit immediate "Checking text..." state
  options.onStatusChange?.({
    status: 'checking',
    originalText,
    correctedText: originalText,
    hasChanges: false,
  });

  // 3. Local distortion inspection (avoids unnecessary Gemini API calls)
  const localCheck = detectClipboardDistortion(originalText);

  if (!localCheck.needsAiCorrection) {
    const hasLocalCleanup =
      localCheck.hasLocalOnlyCleanup && localCheck.localNormalizedText !== originalText;
    const cleanState: ClipCorrectionState = {
      status: 'no_distortion',
      originalText,
      correctedText: hasLocalCleanup ? localCheck.localNormalizedText : originalText,
      confidence: 'high',
      signals: [],
      hasChanges: false,
      checkedAt: Date.now(),
    };
    setCachedCorrection(originalText, {
      status: 'no_distortion',
      correctedText: cleanState.correctedText,
      confidence: 'high',
      hasChanges: false,
      signals: [],
      checkedAt: cleanState.checkedAt ?? Date.now(),
    });
    options.onStatusChange?.(cleanState);
    return cleanState;
  }

  // 4. Enforce sensible input-length limit before sending over network
  if (localCheck.tooLongForAi || localCheck.localNormalizedText.length > MAX_CORRECTION_INPUT_CHARS) {
    const tooLongState: ClipCorrectionState = {
      status: 'unavailable',
      originalText,
      correctedText: originalText,
      signals: localCheck.signals,
      hasChanges: false,
      checkedAt: Date.now(),
      errorDetail: `Text exceeds the ${MAX_CORRECTION_INPUT_CHARS.toLocaleString()}-character automatic AI correction limit.`,
    };
    options.onStatusChange?.(tooLongState);
    return tooLongState;
  }

  // 5. Notify UI that distortion was detected and AI processing is starting
  options.onStatusChange?.({
    status: 'distortion_detected',
    originalText,
    correctedText: originalText,
    signals: localCheck.signals,
    hasChanges: false,
  });

  // 6. Handle offline condition gracefully without blocking clipboard
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const offlineState: ClipCorrectionState = {
      status: 'unavailable',
      originalText,
      correctedText: originalText,
      signals: localCheck.signals,
      hasChanges: false,
      checkedAt: Date.now(),
      errorDetail: 'Offline — original copied text preserved.',
    };
    options.onStatusChange?.(offlineState);
    return offlineState;
  }

  // 7. Deduplicate identical concurrent API calls
  const existingFlight = !options.forceRefresh
    ? inFlightRequests.get(originalText)
    : undefined;
  if (existingFlight) {
    const sharedResult = await existingFlight;
    options.onStatusChange?.(sharedResult);
    return sharedResult;
  }

  const requestPromise = (async (): Promise<ClipCorrectionState> => {
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const onExternalAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) {
        controller.abort();
      } else {
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      const response = await fetch(resolveApiUrl('/api/clipboard/correct'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          text: localCheck.localNormalizedText,
          signals: localCheck.signals,
          contextHint: options.contextHint?.slice(0, 120),
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        status?: string;
        correctedText?: string;
        hasChanges?: boolean;
        confidence?: CorrectionConfidence;
        errorCode?: string;
        message?: string;
      } | null;

      if (!response.ok || !payload || payload.status === 'unavailable') {
        return {
          status: 'unavailable',
          originalText,
          correctedText: originalText,
          signals: localCheck.signals,
          hasChanges: false,
          checkedAt: Date.now(),
          errorDetail:
            payload?.message ||
            (response.status === 429
              ? 'Rate limit reached — original copied text preserved.'
              : 'Correction service unavailable — original copied text preserved.'),
        };
      }

      // Double-check response on client with strict no-symbol and preservation rules
      const validated = sanitizeAiCorrectionResponse(originalText, {
        correctedText: payload.correctedText,
        confidence: payload.confidence,
        hasDistortion: payload.hasChanges,
      });

      const finalStatus = validated.hasChanges ? 'completed' : 'no_distortion';
      const checkedAt = Date.now();

      const completedState: ClipCorrectionState = {
        status: finalStatus,
        originalText,
        correctedText: validated.correctedText,
        confidence: validated.confidence,
        signals: localCheck.signals,
        hasChanges: validated.hasChanges,
        checkedAt,
      };

      setCachedCorrection(originalText, {
        status: finalStatus,
        correctedText: validated.correctedText,
        confidence: validated.confidence,
        hasChanges: validated.hasChanges,
        signals: localCheck.signals,
        checkedAt,
      });

      return completedState;
    } catch (err) {
      const isTimeout = err instanceof DOMException && err.name === 'AbortError';
      return {
        status: 'unavailable',
        originalText,
        correctedText: originalText,
        signals: localCheck.signals,
        hasChanges: false,
        checkedAt: Date.now(),
        errorDetail: isTimeout
          ? 'Correction timed out — original copied text preserved.'
          : 'Network error — original copied text preserved.',
      };
    } finally {
      globalThis.clearTimeout(timeoutId);
      if (options.signal) {
        options.signal.removeEventListener('abort', onExternalAbort);
      }
      inFlightRequests.delete(originalText);
    }
  })();

  inFlightRequests.set(originalText, requestPromise);
  const result = await requestPromise;
  options.onStatusChange?.(result);
  return result;
}
