import type { DetectedTextRegion, Dimensions } from '../types/ocr';
import { clamp } from './selectionMath';

export interface RawOcrBox {
  text: string;
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  level?: 'line' | 'block';
}

export interface NormalizeRegionOptions {
  minConfidence?: number;
  paddingX?: number;
  paddingY?: number;
}

/**
 * Converts pixel-space OCR line/block boxes into normalized 0..1 hit regions
 * with clean whitespace, noise filtering, and subtle padding so tapping anywhere
 * on a word or phrase reliably selects the complete full line/block.
 */
export function normalizeOcrBoxesToRegions(
  rawBoxes: RawOcrBox[],
  sourceDimensions: Dimensions,
  options: NormalizeRegionOptions = {}
): DetectedTextRegion[] {
  if (sourceDimensions.width <= 0 || sourceDimensions.height <= 0) {
    return [];
  }

  const minConfidence = options.minConfidence ?? 25;
  const padX = options.paddingX ?? 0.006;
  const padY = options.paddingY ?? 0.008;

  const normalized: DetectedTextRegion[] = [];
  const seenKeys = new Set<string>();

  rawBoxes.forEach((box, idx) => {
    const cleanText = box.text.replace(/[ \t]+/g, ' ').trim();
    if (!cleanText) return;
    if (box.confidence < minConfidence) return;

    const rawW = box.x1 - box.x0;
    const rawH = box.y1 - box.y0;
    if (rawW <= 2 || rawH <= 2) return;

    const x0 = clamp(box.x0 / sourceDimensions.width - padX, 0, 1);
    const y0 = clamp(box.y0 / sourceDimensions.height - padY, 0, 1);
    const x1 = clamp(box.x1 / sourceDimensions.width + padX, 0, 1);
    const y1 = clamp(box.y1 / sourceDimensions.height + padY, 0, 1);

    const width = x1 - x0;
    const height = y1 - y0;
    if (width <= 0.005 || height <= 0.005) return;

    const dedupeKey = `${cleanText.toLowerCase()}@${Math.round(x0 * 20)}:${Math.round(y0 * 20)}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    normalized.push({
      id: `region-${idx}-${Math.round(x0 * 1000)}-${Math.round(y0 * 1000)}`,
      text: cleanText,
      confidence: Math.round(clamp(box.confidence, 0, 100)),
      x: Number(x0.toFixed(4)),
      y: Number(y0.toFixed(4)),
      width: Number(width.toFixed(4)),
      height: Number(height.toFixed(4)),
      level: box.level ?? 'line',
    });
  });

  // Sort reading order: top-to-bottom, then left-to-right
  return normalized.sort((a, b) => {
    const rowDiff = a.y - b.y;
    if (Math.abs(rowDiff) > 0.015) return rowDiff;
    return a.x - b.x;
  });
}

/**
 * Finds the best matching full-line/block region under a normalized (0..1) tap point.
 * Prefers the smallest enclosing box if two boxes overlap.
 */
export function findRegionAtPoint(
  regions: DetectedTextRegion[],
  normX: number,
  normY: number
): DetectedTextRegion | null {
  const hits = regions.filter(
    (r) =>
      normX >= r.x &&
      normX <= r.x + r.width &&
      normY >= r.y &&
      normY <= r.y + r.height
  );

  if (hits.length === 0) return null;

  return hits.sort((a, b) => a.width * a.height - b.width * b.height)[0];
}
