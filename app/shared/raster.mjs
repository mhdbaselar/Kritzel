const brushSpans = new Map();

/**
 * Returns the horizontal half-width for each row of a strict integer disk.
 * @param {number} radius Positive radius in logical pixels.
 * @returns {Int32Array} Half-widths indexed by distance from the center row.
 */
function diskSpans(radius) {
  let spans = brushSpans.get(radius);
  if (!spans) {
    spans = Int32Array.from({ length: radius }, (_, dy) => Math.ceil(Math.sqrt(radius ** 2 - dy ** 2)) - 1);
    brushSpans.set(radius, spans);
  }
  return spans;
}

/**
 * Builds a rasterizer for a circular brush on an integer line segment.
 * @param {number} width Raster columns.
 * @param {number} height Raster rows.
 * @returns {function(number, number, number, number, number, function(number, number, number): void): void}
 *   Visits each affected row once, with its inclusive clipped left and right columns.
 */
export function createRasterizer(width, height) {
  const left = new Int32Array(height);
  const right = new Int32Array(height);
  return (x0, y0, x1, y1, radius, visit) => {
    const top = Math.max(0, Math.min(y0, y1) - radius + 1);
    const bottom = Math.min(height - 1, Math.max(y0, y1) + radius - 1);
    left.fill(width, top, bottom + 1);
    right.fill(-1, top, bottom + 1);
    const spans = diskSpans(radius);
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const stepX = x0 < x1 ? 1 : -1;
    const stepY = y0 < y1 ? 1 : -1;
    let error = dx - dy;

    // Consecutive Bresenham centers differ by at most one column, so the disk spans on each row form one interval.
    while (true) {
      for (let y = Math.max(top, y0 - radius + 1); y <= Math.min(bottom, y0 + radius - 1); y++) {
        const half = spans[Math.abs(y - y0)];
        left[y] = Math.min(left[y], x0 - half);
        right[y] = Math.max(right[y], x0 + half);
      }
      if (x0 === x1 && y0 === y1) break;
      const twiceError = 2 * error;
      if (twiceError > -dy) {
        error -= dy;
        x0 += stepX;
      }
      if (twiceError < dx) {
        error += dx;
        y0 += stepY;
      }
    }

    for (let y = top; y <= bottom; y++) visit(y, Math.max(0, left[y]), Math.min(width - 1, right[y]));
  };
}
