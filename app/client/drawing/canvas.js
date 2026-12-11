import { board } from '../../shared/protocol.json';
import { displaySize, toBoardPoint } from './geometry.js';
import { createStrokePreview } from './stroke-preview.js';

const { width, height, colors } = board;
const rgb = colors.map(color => color.slice(1).match(/.{2}/g).map(channel => parseInt(channel, 16)));

/**
 * Maintains the persistent logical raster and attaches display resize and pointer listeners.
 * @typedef {{tool: "pen"|"eraser"|"fill", color: number, thickness: number}} Brush
 * @typedef {{x: number, y: number, color: number}} Pixel
 * @param {HTMLCanvasElement} canvas Display canvas with a 2D context.
 * @param {function(Object): boolean} send Attempts to send a drawing command.
 * @returns {{clear: function(): void, snapshot: function(number[][]): void, points: function(Pixel[]): void, acknowledge: function(number): void, configure: function(boolean, Brush): void, command: function("clear"|"undo"): boolean}} Renderer and input controls.
 */
export function createCanvas(canvas, send) {
  const logical = document.createElement('canvas');
  logical.width = width;
  logical.height = height;
  const buffer = logical.getContext('2d', { alpha: false });
  const display = canvas.getContext('2d', { alpha: false });
  const image = buffer.createImageData(width, height);
  const preview = createStrokePreview(paint);
  let renderFrame = 0;
  let inputFrame = 0;
  let sequence = 0;
  let stroke = null;
  let allowed = false;
  let tool;

  /** Schedules one frame to composite the server raster and any pending local segments. */
  function paint() {
    if (renderFrame) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      display.imageSmoothingEnabled = false;
      display.drawImage(logical, 0, 0, canvas.width, canvas.height);
      preview.paint(display, canvas.width, canvas.height);
    });
  }

  /**
   * Queues one point and previews the corresponding segment if the socket accepted it.
   * @param {Brush} brush Settings held for the duration of this stroke.
   * @param {{x: number, y: number}} from Last sent point, or the same point for a new stroke.
   * @param {{x: number, y: number}} to New point in logical pixels.
   * @returns {boolean} Whether the point was queued.
   */
  function sendPoint(brush, from, to) {
    const id = ++sequence;
    if (!send({ ...brush, ...to, sequence: id })) return false;
    preview.add(id, from, to, brush.tool === 'eraser' ? 0 : brush.color, brush.thickness);
    return true;
  }

  /**
   * Resizes only the visible backing store and repaints from the logical buffer.
   */
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const size = displaySize(rect.width, rect.height, window.devicePixelRatio || 1);
    if (size.width === canvas.width && size.height === canvas.height) return;
    finish();
    canvas.width = size.width;
    canvas.height = size.height;
    paint();
  }

  /**
   * Writes a palette entry to the reusable logical image buffer.
   * @param {number} x Logical column.
   * @param {number} y Logical row.
   * @param {number} color Palette index.
   */
  function putPixel(x, y, color) {
    const offset = (y * width + x) * 4;
    const [red, green, blue] = rgb[color];
    image.data[offset] = red;
    image.data[offset + 1] = green;
    image.data[offset + 2] = blue;
    image.data[offset + 3] = 255;
  }

  /**
   * Replaces the logical board with white pixels and schedules repaint.
   */
  function clear() {
    image.data.fill(255);
    buffer.putImageData(image, 0, 0);
    paint();
  }

  /**
   * Replaces the logical raster from a validated server snapshot.
   * @param {number[][]} rows Rows of server palette indices.
   */
  function snapshot(rows) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) putPixel(x, y, rows[y][x]);
    }
    buffer.putImageData(image, 0, 0);
    paint();
  }

  /**
   * Updates changed pixels and transfers the dirty rectangle to the logical canvas.
   * @param {Pixel[]} pixels Validated changes from the server.
   */
  function points(pixels) {
    let left = width, top = height, right = 0, bottom = 0;
    for (const { x, y, color } of pixels) {
      putPixel(x, y, color);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    if (pixels.length) {
      buffer.putImageData(image, 0, 0, left, top, right - left + 1, bottom - top + 1);
      paint();
    }
  }

  /**
   * Sends the last sampled coordinate of the frame using the brush locked at pointer-down.
   */
  function flush() {
    cancelAnimationFrame(inputFrame);
    inputFrame = 0;
    if (!stroke?.pending) return;
    const { pending, last } = stroke;
    if (pending.x !== last.x || pending.y !== last.y) {
      if (sendPoint(stroke.tool, last, pending)) stroke.last = pending;
    }
    stroke.pending = null;
  }

  /**
   * Releases capture and closes the server stroke so the next stroke begins separately.
   * @param {PointerEvent} [event] Pointer event that ended the stroke.
   * @param {boolean} [flushPoint=true] Whether to send the pending point before the end marker.
   */
  function finish(event, flushPoint = true) {
    if (!stroke || (event && stroke.id !== event.pointerId)) return;
    if (flushPoint) flush();
    cancelAnimationFrame(inputFrame);
    inputFrame = 0;
    const { id, tool: activeTool } = stroke;
    stroke = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    send({ ...activeTool, x: null, y: null });
  }

  canvas.addEventListener('pointerdown', event => {
    if (!allowed || stroke || !event.isPrimary || event.button !== 0) return;
    const point = toBoardPoint(event.clientX, event.clientY, canvas.getBoundingClientRect());
    if (!point) return;
    if (tool.tool === 'fill') {
      if (send({ ...tool, ...point })) preview.clear();
      return;
    }
    if (!sendPoint(tool, point, point)) return;
    stroke = { id: event.pointerId, tool, last: point, pending: null };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (stroke?.id !== event.pointerId) return;
    stroke.pending = toBoardPoint(event.clientX, event.clientY, canvas.getBoundingClientRect());
    if (!inputFrame) inputFrame = requestAnimationFrame(flush);
  });
  canvas.addEventListener('pointerup', event => {
    if (stroke?.id !== event.pointerId) return;
    stroke.pending = toBoardPoint(event.clientX, event.clientY, canvas.getBoundingClientRect());
    finish(event);
  });
  canvas.addEventListener('pointercancel', event => finish(event, false));
  canvas.addEventListener('lostpointercapture', event => finish(event));
  canvas.addEventListener('contextmenu', event => { if (allowed) event.preventDefault(); });
  new ResizeObserver(resize).observe(canvas);
  window.addEventListener('resize', resize);

  clear();
  return {
    clear, snapshot, points, acknowledge: preview.acknowledge,
    /**
     * Applies the drawer permission and selects settings for the next stroke.
     * Revoking permission stops input and removes the preview.
     * @param {boolean} enabled Whether the client is connected and allowed to draw.
     * @param {Brush} selectedTool Current brush settings.
     */
    configure(enabled, selectedTool) {
      if (!enabled) {
        finish(undefined, false);
        preview.clear();
      }
      allowed = enabled;
      tool = selectedTool;
      canvas.dataset.active = String(enabled);
    },
    /**
     * Completes any active stroke before sending the board command over the same connection.
     * @param {"clear"|"undo"} tool Requested operation.
     * @returns {boolean} Whether the command was queued.
     */
    command(tool) {
      if (!allowed) return false;
      finish();
      if (!send({ tool })) return false;
      preview.clear();
      return true;
    }
  };
}
