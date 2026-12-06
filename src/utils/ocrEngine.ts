import { createWorker, type Worker } from 'tesseract.js';
import type { OcrLanguage, SelectionRect } from '../types/ocr';

let activeWorker: Worker | null = null;
let activeLanguage: OcrLanguage | null = null;

async function getWorker(
  language: OcrLanguage,
  onProgress: (progress: number, message: string) => void
): Promise<Worker> {
  if (activeWorker && activeLanguage === language) {
    return activeWorker;
  }

  if (activeWorker) {
    try {
      await activeWorker.terminate();
    } catch {
      // Ignore cleanup failures
    }
    activeWorker = null;
    activeLanguage = null;
  }

  onProgress(10, 'Initializing OCR engine...');
  const worker = await createWorker(language, 1, {
    logger: (entry) => {
      if (typeof entry.progress === 'number') {
        const pct = Math.round(entry.progress * 100);
        if (entry.status === 'recognizing text') {
          onProgress(pct, `Reading text (${pct}%)`);
        } else if (entry.status === 'loading language traineddata') {
          onProgress(Math.max(15, Math.round(pct * 0.4)), 'Loading language model...');
        }
      }
    },
  });

  activeWorker = worker;
  activeLanguage = language;
  return worker;
}

/**
 * Crops the requested pixel region from a source image or video element,
 * upscales small captures for higher OCR legibility, and automatically inverts
 * dark-mode UI frames (like dark code editors or terminals) so Tesseract
 * receives high-contrast dark text on a light canvas.
 */
export function prepareCanvasForOcr(
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  cropRect: SelectionRect
): HTMLCanvasElement {
  const scale = cropRect.width < 450 || cropRect.height < 140 ? 2 : 1.5;
  const targetWidth = Math.max(1, Math.round(cropRect.width * scale));
  const targetHeight = Math.max(1, Math.round(cropRect.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    source,
    cropRect.x,
    cropRect.y,
    cropRect.width,
    cropRect.height,
    0,
    0,
    targetWidth,
    targetHeight
  );

  const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
  const data = imageData.data;

  // Estimate average luminance to detect dark-mode screens (e.g. YouTube dark code videos)
  let totalLuminance = 0;
  const pixelCount = data.length / 4;
  for (let i = 0; i < data.length; i += 16) {
    totalLuminance += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  const sampledCount = Math.max(1, Math.ceil(pixelCount / 4));
  const avgLuminance = totalLuminance / sampledCount;
  const isDarkBackground = avgLuminance < 115;

  // Convert to high-contrast grayscale (inverting dark backgrounds)
  for (let i = 0; i < data.length; i += 4) {
    let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (isDarkBackground) {
      gray = 255 - gray;
    }
    // Gentle contrast stretch centered around mid-gray
    const contrasted = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 128));
    data[i] = contrasted;
    data[i + 1] = contrasted;
    data[i + 2] = contrasted;
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas;
}

export async function runOcrOnCanvas(
  canvas: HTMLCanvasElement,
  language: OcrLanguage,
  onProgress: (progress: number, message: string) => void
): Promise<{ text: string; confidence: number }> {
  const worker = await getWorker(language, onProgress);
  onProgress(25, 'Scanning selected region...');
  const result = await worker.recognize(canvas);
  return {
    text: result.data.text ?? '',
    confidence: typeof result.data.confidence === 'number' ? result.data.confidence : 0,
  };
}
