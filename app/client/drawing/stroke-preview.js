import { board } from '../../shared/protocol.json';
import { createRasterizer } from '../../shared/raster.mjs';

const { width, height, colors } = board;
const maxPendingSegments = 96;
const previewLifetime = 1500;

/** @typedef {{x: number, y: number}} Point */

/**
 * Overlays only pending local stroke segments. The authoritative raster is owned by createCanvas.
 * @param {function(): void} repaint Schedules a frame when the overlay changes asynchronously.
 * @returns {{add: function(number, Point, Point, number, number): void, acknowledge: function(number): void, clear: function(): void,
 *   paint: function(CanvasRenderingContext2D, number, number): void}} Preview controls.
 */
export function createStrokePreview(repaint) {
  const rasterize = createRasterizer(width, height);
  const pending = [];
  let layer;
  let expireTimer;

  /** Discards expired predictions, including messages from an older server that does not acknowledge them. */
  function expire() {
    clearTimeout(expireTimer);
    const now = performance.now();
    const length = pending.length;
    while (pending.length && pending[0].expires <= now) pending.shift();
    if (pending.length !== length) repaint();
    if (pending.length) expireTimer = setTimeout(expire, Math.max(1, pending[0].expires - now));
  }

  return {
    /**
     * Adds the exact integer segment sent to the server, or a dot when the stroke starts.
     * @param {number} sequence Sequence number on the drawing request.
     * @param {Point} from Previous sent point.
     * @param {Point} to New sent point.
     * @param {number} color Palette index, including the board background for erasing.
     * @param {number} radius Brush radius in logical pixels.
     */
    add(sequence, from, to, color, radius) {
      if (pending.length === maxPendingSegments) pending.shift();
      pending.push({ sequence, from, to, color, radius, expires: performance.now() + previewLifetime });
      if (pending.length === 1) expire();
      repaint();
    },
    /**
     * Drops predictions whose deltas were published or whose commands were rejected.
     * @param {number} sequence Latest processed request for this drawer.
     */
    acknowledge(sequence) {
      const length = pending.length;
      while (pending.length && pending[0].sequence <= sequence) pending.shift();
      if (length !== pending.length) {
        expire();
        repaint();
      }
    },
    /** Discards every pending segment and schedules repaint of the authoritative board alone. */
    clear() {
      if (!pending.length) return;
      pending.length = 0;
      expire();
      repaint();
    },
    /**
     * Renders opaque preview pixels on a transparent logical layer and scales it over the displayed board.
     * @param {CanvasRenderingContext2D} context Visible board context.
     * @param {number} displayWidth Backing-store width in physical pixels.
     * @param {number} displayHeight Backing-store height in physical pixels.
     */
    paint(context, displayWidth, displayHeight) {
      if (!pending.length) return;
      if (!layer) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        layer = canvas.getContext('2d');
      }
      layer.clearRect(0, 0, width, height);
      for (const { from, to, color, radius } of pending) {
        layer.fillStyle = colors[color];
        rasterize(from.x, from.y, to.x, to.y, radius, (y, left, right) => layer.fillRect(left, y, right - left + 1, 1));
      }
      context.drawImage(layer.canvas, 0, 0, displayWidth, displayHeight);
    }
  };
}
