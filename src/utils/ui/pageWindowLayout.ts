/**
 * Per-row height prefix-sum layout (Fenwick tree) for page-windowed song lists.
 *
 * Song rows do not share a fixed height: titles and artists wrap up to 2 lines,
 * optional `alia` subtitles add a third line, and mobile/desktop breakpoints
 * change card padding. Replacing unmounted rows above the viewport with a single
 * average `rangeStart * rowSize` shifts every visible row whenever tall or short
 * rows leave the window, causing visible bounce and wrong scroll travel.
 *
 * Storing each row's measured height in a Binary Indexed Tree gives O(log N)
 * `offsetOf`, `totalHeight`, `indexAtOffset`, and `setHeight`, so unmounting a
 * measured row replaces it with its exact height (0px shift), and newly measured
 * rows mounted above the viewport report their exact delta for `scrollTop`
 * compensation in the same frame.
 */

const HEIGHT_EPSILON = 0.25;

export interface WindowRange {
  start: number;
  end: number;
}

export class PageWindowLayout {
  private _count = 0;
  private _estimate: number;
  private heights = new Float32Array(0);
  private measured = new Uint8Array(0);
  private bit = new Float64Array(1);

  constructor(count: number, estimate: number) {
    this._estimate = Math.max(1, estimate);
    this.reset(count, this._estimate);
  }

  get count(): number {
    return this._count;
  }

  get defaultHeight(): number {
    return this._estimate;
  }

  /** Replace all rows with a fresh uniform estimate. */
  reset(count: number, estimate = this._estimate): void {
    const safeCount = Math.max(0, Math.floor(count));
    const safeEstimate = Math.max(1, estimate);
    this._count = safeCount;
    this._estimate = safeEstimate;
    this.ensureCapacity(safeCount);
    this.heights.fill(safeEstimate, 0, safeCount);
    this.measured.fill(0, 0, safeCount);
    this.rebuildTree();
  }

  /**
   * Grow or shrink row count while keeping measured heights for indices that
   * remain in range (used when chunk hydration appends tail rows).
   */
  resize(nextCount: number): void {
    const safeCount = Math.max(0, Math.floor(nextCount));
    if (safeCount === this._count) return;
    const prevCount = this._count;
    this.ensureCapacity(safeCount);
    if (safeCount > prevCount) {
      this.heights.fill(this._estimate, prevCount, safeCount);
      this.measured.fill(0, prevCount, safeCount);
    }
    this._count = safeCount;
    this.rebuildTree();
  }

  /**
   * Update the fallback height for unmeasured rows only. Call only at rest near
   * the top of the list (before scrolling), never mid-scroll.
   */
  setDefaultHeight(estimate: number): void {
    const safeEstimate = Math.max(1, estimate);
    if (Math.abs(safeEstimate - this._estimate) < HEIGHT_EPSILON) return;
    this._estimate = safeEstimate;
    for (let i = 0; i < this._count; i++) {
      if (!this.measured[i]) this.heights[i] = safeEstimate;
    }
    this.rebuildTree();
  }

  heightOf(index: number): number {
    if (index < 0 || index >= this._count) return this._estimate;
    return this.heights[index];
  }

  isMeasured(index: number): boolean {
    return index >= 0 && index < this._count && this.measured[index] === 1;
  }

  /**
   * Record a row's measured layout pitch and return `actual - previous`.
   * Ignores sub-quarter-pixel noise so fractional DPR rounding cannot jitter.
   */
  setHeight(index: number, actualHeight: number): number {
    if (index < 0 || index >= this._count || !(actualHeight > 0)) return 0;
    const prev = this.heights[index];
    this.measured[index] = 1;
    const delta = actualHeight - prev;
    if (Math.abs(delta) < HEIGHT_EPSILON) return 0;
    this.heights[index] = actualHeight;
    for (let i = index + 1; i <= this._count; i += i & -i) {
      this.bit[i] += delta;
    }
    return delta;
  }

  /** Exact cumulative height of rows `[0, index)`. */
  offsetOf(index: number): number {
    const clamped = Math.max(0, Math.min(this._count, Math.floor(index)));
    let sum = 0;
    for (let i = clamped; i > 0; i -= i & -i) {
      sum += this.bit[i];
    }
    return sum;
  }

  /** Total layout height across all rows. */
  totalHeight(): number {
    return this.offsetOf(this._count);
  }

  /** Index of the row covering offset `y` (clamped to `[0, count - 1]`). */
  indexAtOffset(y: number): number {
    if (this._count <= 0 || y <= 0) return 0;
    let idx = 0;
    let acc = 0;
    let step = 1;
    while (step << 1 <= this._count) step <<= 1;
    for (; step > 0; step >>= 1) {
      const next = idx + step;
      if (next <= this._count && acc + this.bit[next] <= y) {
        idx = next;
        acc += this.bit[next];
      }
    }
    return Math.min(idx, this._count - 1);
  }

  /** The first row that begins at offset `y` or after it; `count` when none does. */
  firstRowFrom(y: number): number {
    if (y <= 0) return 0;
    const index = this.indexAtOffset(y);
    return this.offsetOf(index) < y ? index + 1 : index;
  }

  /**
   * Compute `[start, end)` to render for `[viewTop, viewBottom]` within `loaded`
   * rows. Applies overscan hysteresis unless `force` is true so continuous drags
   * stay inside the mounted buffer without churning Vue rows every frame.
   */
  computeRange(
    viewTop: number,
    viewBottom: number,
    loaded: number,
    overscan: number,
    prevStart: number,
    prevEnd: number,
    force = false,
  ): WindowRange {
    if (loaded <= 0) return { start: 0, end: 0 };
    const maxStart = Math.max(0, loaded - 1);
    const visibleStart = Math.min(maxStart, this.indexAtOffset(Math.max(0, viewTop)));
    const visibleEnd = Math.min(
      loaded,
      Math.max(visibleStart + 1, this.indexAtOffset(Math.max(0, viewBottom)) + 1),
    );

    if (!force && prevStart >= 0 && prevEnd > prevStart && prevEnd <= loaded) {
      const keepMargin = Math.max(2, Math.floor(overscan / 2));
      const topHealthy = prevStart === 0 || visibleStart - prevStart >= keepMargin;
      const bottomHealthy = prevEnd >= loaded || prevEnd - visibleEnd >= keepMargin;
      if (topHealthy && bottomHealthy) {
        return { start: prevStart, end: prevEnd };
      }
    }

    const start = Math.min(maxStart, Math.max(0, visibleStart - overscan));
    const end = Math.min(loaded, Math.max(start + 1, visibleEnd + overscan));
    return { start, end };
  }

  private ensureCapacity(minSize: number): void {
    if (minSize <= this.heights.length) return;
    let nextCap = Math.max(32, this.heights.length || 32);
    while (nextCap < minSize) nextCap *= 2;
    const nextHeights = new Float32Array(nextCap);
    nextHeights.set(this.heights);
    const nextMeasured = new Uint8Array(nextCap);
    nextMeasured.set(this.measured);
    this.heights = nextHeights;
    this.measured = nextMeasured;
    this.bit = new Float64Array(nextCap + 1);
  }

  private rebuildTree(): void {
    const n = this._count;
    this.bit.fill(0, 0, n + 1);
    for (let i = 1; i <= n; i++) {
      this.bit[i] = this.heights[i - 1];
    }
    for (let i = 1; i <= n; i++) {
      const parent = i + (i & -i);
      if (parent <= n) this.bit[parent] += this.bit[i];
    }
  }
}
