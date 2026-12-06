import type { Dimensions, SelectionRect } from '../types/ocr';

export const MIN_SELECTION_PX = 12;

export function normalizeDragRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  bounds: Dimensions
): SelectionRect {
  const clampedStartX = clamp(startX, 0, bounds.width);
  const clampedStartY = clamp(startY, 0, bounds.height);
  const clampedEndX = clamp(endX, 0, bounds.width);
  const clampedEndY = clamp(endY, 0, bounds.height);

  const x = Math.min(clampedStartX, clampedEndX);
  const y = Math.min(clampedStartY, clampedEndY);
  const width = Math.abs(clampedEndX - clampedStartX);
  const height = Math.abs(clampedEndY - clampedStartY);

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

export function isSelectionValid(rect: SelectionRect | null): boolean {
  if (!rect) return false;
  return rect.width >= MIN_SELECTION_PX && rect.height >= MIN_SELECTION_PX;
}

export function mapDisplayRectToSourcePixels(
  selection: SelectionRect,
  displayBounds: Dimensions,
  sourceDimensions: Dimensions
): SelectionRect {
  if (
    displayBounds.width <= 0 ||
    displayBounds.height <= 0 ||
    sourceDimensions.width <= 0 ||
    sourceDimensions.height <= 0
  ) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const scaleX = sourceDimensions.width / displayBounds.width;
  const scaleY = sourceDimensions.height / displayBounds.height;

  const rawX = Math.floor(selection.x * scaleX);
  const rawY = Math.floor(selection.y * scaleY);
  const rawW = Math.ceil(selection.width * scaleX);
  const rawH = Math.ceil(selection.height * scaleY);

  const x = clamp(rawX, 0, Math.max(0, sourceDimensions.width - 1));
  const y = clamp(rawY, 0, Math.max(0, sourceDimensions.height - 1));
  const width = clamp(rawW, 1, sourceDimensions.width - x);
  const height = clamp(rawH, 1, sourceDimensions.height - y);

  return { x, y, width, height };
}

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(Math.max(value, min), max);
}
