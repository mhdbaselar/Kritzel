const undoLimit = 30;

/**
 * Stores the authoritative raster and the latest changed color at each pixel.
 * @typedef {{x: number, y: number, color: number}} Pixel
 */
module.exports = class Board {
  #canvas;
  #width;
  #height;
  #initialColor;
  #backgroundColor;
  #previousPoint = null;
  #points = new Map();
  #fillQueue;
  /** @type {Uint8Array[]} */
  #undo = [];
  /** @type {Uint8Array|null} */
  #strokeBefore = null;

  /**
   * Creates a board initialized to a palette color.
   * @param {number} width Logical columns.
   * @param {number} height Logical rows.
   * @param {number} initialColor Palette index restored by clear and erase.
   */
  constructor(width, height, initialColor) {
    this.#width = width;
    this.#height = height;
    this.#initialColor = initialColor;
    this.reset();
  }

  /**
   * Rasterizes a segment from the previous point and queues its changed pixels.
   * @param {number|null} x Logical column, or null with y to end the stroke.
   * @param {number|null} y Logical row, or null with x to end the stroke.
   * @param {number} color Palette index.
   * @param {number} thickness Brush radius in logical pixels.
   */
  draw(x, y, color, thickness) {
    if (x === null && y === null) {
      this.endStroke();
      return;
    }
    let [startX, startY] = this.#previousPoint || [x, y];
    const dx = Math.abs(x - startX);
    const dy = Math.abs(y - startY);
    const stepX = startX < x ? 1 : -1;
    const stepY = startY < y ? 1 : -1;
    let error = dx - dy;

    while (true) {
      this.#drawPoint(startX, startY, color, thickness);
      if (startX === x && startY === y) break;
      const twiceError = 2 * error;
      if (twiceError > -dy) {
        error -= dy;
        startX += stepX;
      }
      if (twiceError < dx) {
        error += dx;
        startY += stepY;
      }
    }
    this.#previousPoint = [x, y];
  }

  /**
   * Rasterizes a segment in the board background color.
   * @param {number|null} x Logical column, or null to end the stroke.
   * @param {number|null} y Logical row, or null to end the stroke.
   * @param {number} thickness Eraser radius in logical pixels.
   */
  erase(x, y, thickness) {
    this.draw(x, y, this.#backgroundColor, thickness);
  }

  /**
   * Completes the current stroke as a single action if it changed pixels.
   */
  endStroke() {
    this.#previousPoint = null;
    if (this.#strokeBefore) {
      this.#remember(this.#strokeBefore);
      this.#strokeBefore = null;
    }
  }

  /**
   * Releases the finished turn's history without changing its final drawing or pending deltas.
   */
  endTurn() {
    this.#previousPoint = null;
    this.#strokeBefore = null;
    this.#undo.length = 0;
  }

  /**
   * Starts with the initial background and an empty undo history.
   */
  reset() {
    this.#canvas = Array.from({ length: this.#height }, () => Array(this.#width));
    this.#wipe();
    this.endTurn();
  }

  /**
   * Clears the board as one undoable action. Clearing an empty board is a no-op.
   * @returns {boolean} Whether pixels changed.
   */
  clear() {
    this.endStroke();
    if (!this.#canvas.some(row => row.some(color => color !== this.#initialColor))) return false;
    this.#remember(this.#capture());
    this.#wipe();
    return true;
  }

  /**
   * Restores the board before the latest action and invalidates queued pixel deltas.
   * An interrupted stroke is completed before looking up that action.
   * @returns {boolean} Whether a snapshot was restored.
   */
  undo() {
    this.endStroke();
    const snapshot = this.#undo.pop();
    if (!snapshot) return false;
    for (let y = 0; y < this.#height; y++) {
      const row = this.#canvas[y];
      for (let x = 0; x < this.#width; x++) row[x] = snapshot[y * this.#width + x];
    }
    this.#points.clear();
    return true;
  }

  /** @returns {boolean} Whether there is a completed action to undo. */
  get canUndo() {
    return this.#undo.length > 0;
  }

  /**
   * Recolors the four-connected region surrounding a validated coordinate. A changed snapshot supersedes queued deltas.
   * @param {number} x Logical column.
   * @param {number} y Logical row.
   * @param {number} color New palette index.
   * @returns {boolean} Whether pixels changed.
   */
  fill(x, y, color) {
    this.endStroke();
    const previousColor = this.#canvas[y][x];
    if (color === previousColor) return false;

    this.#remember(this.#capture());
    const queue = this.#fillQueue ??= new Int32Array(this.#width * this.#height);
    let tail = 0;
    const visit = (px, py) => {
      if (this.#canvas[py][px] !== previousColor) return;
      this.#canvas[py][px] = color;
      queue[tail++] = py * this.#width + px;
    };

    visit(x, y);
    for (let head = 0; head < tail; head++) {
      const position = queue[head];
      const px = position % this.#width;
      const py = Math.floor(position / this.#width);
      if (px > 0) visit(px - 1, py);
      if (px + 1 < this.#width) visit(px + 1, py);
      if (py > 0) visit(px, py - 1);
      if (py + 1 < this.#height) visit(px, py + 1);
    }
    this.#points.clear();
    return true;
  }

  /**
   * Returns the live raster for immediate serialization. Callers must treat the rows as read-only.
   * @returns {number[][]} Palette indices indexed by row and column.
   */
  getBoard() {
    return this.#canvas;
  }

  /**
   * Drains the pending changes in a single batch.
   * @returns {Pixel[]} Latest color for each changed pixel.
   */
  takePoints() {
    const points = Array.from(this.#points.values());
    this.#points.clear();
    return points;
  }

  /**
   * Saves the board on the first actual pixel change of a stroke and queues changed pixels.
   * @param {number} x Brush center column.
   * @param {number} y Brush center row.
   * @param {number} color Palette index to paint.
   * @param {number} thickness Brush radius in logical pixels.
   */
  #drawPoint(x, y, color, thickness) {
    for (let py = Math.max(0, y - thickness + 1); py < Math.min(this.#height, y + thickness); py++) {
      for (let px = Math.max(0, x - thickness + 1); px < Math.min(this.#width, x + thickness); px++) {
        if ((px - x) ** 2 + (py - y) ** 2 >= thickness ** 2 || this.#canvas[py][px] === color) continue;
        this.#strokeBefore ??= this.#capture();
        this.#canvas[py][px] = color;
        const index = py * this.#width + px;
        const point = this.#points.get(index);
        if (point) point.color = color;
        else this.#points.set(index, { x: px, y: py, color });
      }
    }
  }

  /**
   * Copies the palette raster into a flat buffer to keep each snapshot to one byte per pixel.
   * @returns {Uint8Array} Colors in row-major order.
   */
  #capture() {
    const snapshot = new Uint8Array(this.#width * this.#height);
    for (let y = 0; y < this.#height; y++) snapshot.set(this.#canvas[y], y * this.#width);
    return snapshot;
  }

  /**
   * Appends an action and evicts the oldest entry when the history is full.
   * @param {Uint8Array} snapshot Board immediately before that action.
   */
  #remember(snapshot) {
    if (this.#undo.length === undoLimit) this.#undo.shift();
    this.#undo.push(snapshot);
  }

  /**
   * Restores the background and discards deltas superseded by the clear.
   */
  #wipe() {
    this.#backgroundColor = this.#initialColor;
    for (const row of this.#canvas) row.fill(this.#initialColor);
    this.#points.clear();
  }
};
