import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  detectClipboardDistortion,
  MAX_CORRECTION_INPUT_CHARS,
} from './src/utils/distortionDetector.ts';
import { sanitizeAiCorrectionResponse } from './src/utils/correctionValidator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const REQUESTED_MODEL = 'gemini-3.5-flash-lite';
const CONFIGURED_MODEL =
  process.env.GEMINI_CORRECTION_MODEL?.trim() || REQUESTED_MODEL;
const GEMINI_TIMEOUT_MS = 12_000;

/**
 * Exact system instruction specified for the silent clipboard restoration engine.
 */
const CLIPBOARD_CORRECTION_SYSTEM_INSTRUCTION = `You are an automated clipboard text restoration engine.

Your ONLY responsibility is to detect and repair text distortion caused by OCR errors, character recognition mistakes, copying errors, and corrupted text.

You are NOT a chatbot.

Never ask questions. Never initiate conversations. Never explain your work. Never provide suggestions.

Analyse the supplied text and correct only characters, numbers, words, and spacing that are demonstrably or highly likely to be distorted.

Use contextual understanding to distinguish visually similar alphabets and numbers.

Never use special symbols, placeholders, or decorative characters to replace missing or distorted alphabets or numbers.

Preserve legitimate punctuation and symbols already present in the original text.

Never invent names, case numbers, dates, legal references, amounts, or other factual information.

Do not paraphrase, translate, summarise, rewrite, or improve grammar.

Preserve the original meaning, formatting, paragraph structure, and sentence order.

If the text is already correct, return it unchanged.

If a correction is uncertain, preserve the original characters instead of guessing.

Return ONLY the corrected text in the required structured response format. Do not include explanations, greetings, questions, or conversational content.`;

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getErrorStatusCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { status?: unknown; code?: unknown };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.code === 'number') return candidate.code;
  const message = err instanceof Error ? err.message : String(err);
  if (/\b404\b|NOT_FOUND/i.test(message)) return 404;
  if (/\b429\b|RESOURCE_EXHAUSTED/i.test(message)) return 429;
  if (/\b403\b|PERMISSION_DENIED/i.test(message)) return 403;
  if (/\b400\b|API_KEY_INVALID/i.test(message)) return 400;
  return null;
}

async function callGeminiWithTimeout(
  ai: GoogleGenAI,
  text: string,
  signals: string[],
  contextHint: string
) {
  const promptLines = [
    'Restore OCR and copying distortions in the following clipboard text.',
    'Use valid alphabets and numbers only; never insert placeholder symbols.',
    'Preserve legitimate existing punctuation, line breaks, names, case numbers, dates, and non-English scripts such as Hindi/Devanagari.',
  ];
  if (contextHint) {
    promptLines.push(`Source label: ${contextHint}`);
  }
  if (signals.length > 0) {
    promptLines.push(`Detected local signals: ${signals.join(', ')}`);
  }
  promptLines.push('--- CLIPBOARD TEXT START ---');
  promptLines.push(text);
  promptLines.push('--- CLIPBOARD TEXT END ---');

  const geminiPromise = ai.models.generateContent({
    model: CONFIGURED_MODEL,
    contents: promptLines.join('\n'),
    config: {
      systemInstruction: CLIPBOARD_CORRECTION_SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          hasDistortion: {
            type: Type.BOOLEAN,
            description: 'True only if demonstrable distortion was corrected.',
          },
          correctedText: {
            type: Type.STRING,
            description:
              'The restored text using valid alphabets, numbers, and original legitimate punctuation only. Unchanged if no reliable fix.',
          },
          confidence: {
            type: Type.STRING,
            description: 'One of: high, medium, low.',
          },
        },
        required: ['hasDistortion', 'correctedText', 'confidence'],
      },
    },
  });

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error('GEMINI_TIMEOUT'));
    }, GEMINI_TIMEOUT_MS);
  });

  try {
    return await Promise.race([geminiPromise, timeoutPromise]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      model: CONFIGURED_MODEL,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/clipboard/correct', async (req, res) => {
    const body = req.body as {
      text?: unknown;
      signals?: unknown;
      contextHint?: unknown;
    } | null;

    if (!body || typeof body.text !== 'string') {
      res.status(400).json({
        status: 'unavailable',
        errorCode: 'INVALID_INPUT',
        message: 'Clipboard text must be a non-empty string.',
      });
      return;
    }

    const originalText = body.text;
    if (!originalText.trim()) {
      res.json({
        status: 'no_distortion',
        correctedText: originalText,
        hasChanges: false,
        confidence: 'high',
      });
      return;
    }

    if (originalText.length > MAX_CORRECTION_INPUT_CHARS) {
      res.status(413).json({
        status: 'unavailable',
        errorCode: 'TEXT_TOO_LONG',
        message: `Clipboard text exceeds the ${MAX_CORRECTION_INPUT_CHARS}-character correction limit.`,
      });
      return;
    }

    // Re-verify locally on the server so unnecessary API calls are never sent
    const serverCheck = detectClipboardDistortion(originalText);
    if (!serverCheck.needsAiCorrection) {
      res.json({
        status: 'no_distortion',
        correctedText: serverCheck.localNormalizedText,
        hasChanges: false,
        confidence: 'high',
      });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        status: 'unavailable',
        errorCode: 'API_KEY_MISSING',
        message: 'AI correction service is not currently configured — original copied text preserved.',
      });
      return;
    }

    const safeContextHint =
      typeof body.contextHint === 'string'
        ? body.contextHint.replace(/[\r\n]+/g, ' ').trim().slice(0, 120)
        : '';
    const safeSignals = Array.isArray(body.signals)
      ? body.signals
          .filter((item): item is string => typeof item === 'string')
          .slice(0, 8)
      : serverCheck.signals;

    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await callGeminiWithTimeout(
          ai,
          serverCheck.localNormalizedText,
          safeSignals,
          safeContextHint
        );

        const rawJson = (response.text ?? '').trim();
        if (!rawJson) {
          res.status(502).json({
            status: 'unavailable',
            errorCode: 'EMPTY_RESPONSE',
            message: 'AI correction returned an empty response — original text preserved.',
          });
          return;
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawJson) as Record<string, unknown>;
        } catch {
          res.status(502).json({
            status: 'unavailable',
            errorCode: 'MALFORMED_RESPONSE',
            message: 'AI correction could not be verified — original text preserved.',
          });
          return;
        }

        const validated = sanitizeAiCorrectionResponse(originalText, parsed);

        res.json({
          status: validated.hasChanges ? 'completed' : 'no_distortion',
          correctedText: validated.correctedText,
          hasChanges: validated.hasChanges,
          confidence: validated.confidence,
          model: CONFIGURED_MODEL,
        });
        return;
      } catch (err) {
        lastError = err;
        const statusCode = getErrorStatusCode(err);

        // Retry once with short backoff only on transient 429 / 5xx errors
        if (
          attempt === 0 &&
          (statusCode === 429 || (statusCode !== null && statusCode >= 500))
        ) {
          await new Promise((resolve) => setTimeout(resolve, 650));
          continue;
        }
        break;
      }
    }

    const statusCode = getErrorStatusCode(lastError);
    const errMessage =
      lastError instanceof Error ? lastError.message : 'Unknown Gemini API error';

    if (errMessage === 'GEMINI_TIMEOUT') {
      res.status(504).json({
        status: 'unavailable',
        errorCode: 'TIMEOUT',
        message: 'Correction timed out — original copied text preserved.',
      });
      return;
    }

    if (statusCode === 404) {
      // Never silently substitute another model — report unavailability clearly
      res.status(502).json({
        status: 'unavailable',
        errorCode: 'MODEL_UNAVAILABLE',
        model: CONFIGURED_MODEL,
        message: `Model "${CONFIGURED_MODEL}" is unavailable — original copied text preserved.`,
      });
      return;
    }

    if (statusCode === 429) {
      res.status(429).json({
        status: 'unavailable',
        errorCode: 'RATE_LIMITED',
        message: 'Rate limit reached — original copied text preserved.',
      });
      return;
    }

    if (statusCode === 403 || statusCode === 400) {
      res.status(502).json({
        status: 'unavailable',
        errorCode: 'API_KEY_ERROR',
        message: 'AI correction service could not authorize — original copied text preserved.',
      });
      return;
    }

    res.status(502).json({
      status: 'unavailable',
      errorCode: 'UPSTREAM_ERROR',
      message: 'Correction service is temporarily unavailable — original copied text preserved.',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `ClipLens server listening on http://localhost:${PORT} (model: ${CONFIGURED_MODEL})`
    );
  });
}

void startServer();
