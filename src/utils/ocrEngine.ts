import { createWorker, type Worker } from 'tesseract.js';
import type { DetectedTextRegion, OcrLanguage, SelectionRect } from '../types/ocr';
import { normalizeOcrBoxesToRegions, type RawOcrBox } from './textRegions';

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

  let totalLuminance = 0;
  const pixelCount = data.length / 4;
  for (let i = 0; i < data.length; i += 16) {
    totalLuminance += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  const sampledCount = Math.max(1, Math.ceil(pixelCount / 4));
  const avgLuminance = totalLuminance / sampledCount;
  const isDarkBackground = avgLuminance < 115;

  for (let i = 0; i < data.length; i += 4) {
    let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (isDarkBackground) {
      gray = 255 - gray;
    }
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
): Promise<{ text: string; confidence: number; regions: DetectedTextRegion[] }> {
  const worker = await getWorker(language, onProgress);
  onProgress(25, 'Detecting selectable text blocks...');

  // Request structured blocks output so every full line/block has exact bounding boxes
  const result = await worker.recognize(canvas, {}, { text: true, blocks: true });

  const rawBoxes: RawOcrBox[] = [];
  const blocks = result.data.blocks ?? [];

  for (const block of blocks) {
    const paragraphs = block.paragraphs ?? [];
    let addedLineInBlock = false;

    for (const paragraph of paragraphs) {
      const lines = paragraph.lines ?? [];
      for (const line of lines) {
        const cleanLine = (line.text ?? '').trim();
        if (!cleanLine || !line.bbox) continue;
        rawBoxes.push({
          text: cleanLine,
          confidence: line.confidence ?? block.confidence ?? result.data.confidence ?? 0,
          x0: line.bbox.x0,
          y0: line.bbox.y0,
          x1: line.bbox.x1,
          y1: line.bbox.y1,
          level: 'line',
        });
        addedLineInBlock = true;
      }
    }

    if (!addedLineInBlock && block.text?.trim() && block.bbox) {
      rawBoxes.push({
        text: block.text.trim(),
        confidence: block.confidence ?? result.data.confidence ?? 0,
        x0: block.bbox.x0,
        y0: block.bbox.y0,
        x1: block.bbox.x1,
        y1: block.bbox.y1,
        level: 'block',
      });
    }
  }

  const regions = normalizeOcrBoxesToRegions(rawBoxes, {
    width: canvas.width,
    height: canvas.height,
  });

  return {
    text: result.data.text ?? '',
    confidence: typeof result.data.confidence === 'number' ? result.data.confidence : 0,
    regions,
  };
}
