import { board } from '../../shared/protocol.json';

/**
 * Maps viewport coordinates to the shared raster, clamping captured pointers at the edges.
 * @param {number} clientX Horizontal pointer coordinate in CSS pixels.
 * @param {number} clientY Vertical pointer coordinate in CSS pixels.
 * @param {{left: number, top: number, width: number, height: number}} rect Visible canvas rectangle.
 * @returns {?{x: number, y: number}} Logical pixel, or null when the canvas has no size.
 */
export function toBoardPoint(clientX, clientY, rect) {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.floor((clientX - rect.left) * board.width / rect.width);
  const y = Math.floor((clientY - rect.top) * board.height / rect.height);
  return { x: Math.max(0, Math.min(board.width - 1, x)), y: Math.max(0, Math.min(board.height - 1, y)) };
}

/**
 * Converts a CSS box size to physical backing-store pixels.
 * @param {number} width Width in CSS pixels.
 * @param {number} height Height in CSS pixels.
 * @param {number} dpr Device pixels per CSS pixel.
 * @returns {{width: number, height: number}} Rounded backing-store size.
 */
export function displaySize(width, height, dpr) {
  return { width: Math.max(1, Math.round(width * dpr)), height: Math.max(1, Math.round(height * dpr)) };
}
