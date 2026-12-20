import { ARTBOARD } from '../grids/grids';
import type { Pt } from '../engine/math';

/** Camera for the SVG canvas: a viewBox matched to the container's aspect ratio. */
export class Viewport {
  x = 0;
  y = 0;
  w = ARTBOARD * 1.1;
  h = ARTBOARD * 1.1;
  fitScale = 1;
  private el: SVGSVGElement;
  private listeners = new Set<() => void>();
  private ro: ResizeObserver;
  /** True until the user zooms or pans: the view keeps fitting while the window changes. */
  private fitMode = true;

  constructor(el: SVGSVGElement) {
    this.el = el;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.fit();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private get cw(): number {
    return this.el.clientWidth || 1;
  }

  private get ch(): number {
    return this.el.clientHeight || 1;
  }

  /** Screen pixels per document unit. */
  get scale(): number {
    return this.cw / this.w;
  }

  get percent(): number {
    return Math.round(this.scale * 100);
  }

  set(x: number, y: number): void {
    this.fitMode = false;
    this.x = x;
    this.y = y;
    this.apply();
  }

  fit(): void {
    const s = Math.min(this.cw, this.ch) / (ARTBOARD * 1.08);
    this.fitScale = s;
    this.setSize(s, ARTBOARD / 2, ARTBOARD / 2, this.cw / 2, this.ch / 2);
    this.fitMode = true;
  }

  zoomBy(factor: number): void {
    this.zoomAt(this.cw / 2, this.ch / 2, factor);
  }

  /** Zooms to an absolute scale (1 = one document unit per pixel) around the view centre. */
  zoomTo(scale: number): void {
    this.setSize(scale, this.x + this.w / 2, this.y + this.h / 2, this.cw / 2, this.ch / 2);
  }

  /** Zooms around a client-space point so the artwork under it stays put. */
  zoomAt(clientX: number, clientY: number, factor: number): void {
    const rect = this.el.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const p = this.toDoc(clientX, clientY);
    this.setSize(this.scale * factor, p.x, p.y, px, py);
  }

  private setSize(scale: number, docX: number, docY: number, px: number, py: number): void {
    const s = Math.min(this.fitScale * 40, Math.max(this.fitScale * 0.15, scale));
    this.fitMode = false;
    this.w = this.cw / s;
    this.h = this.ch / s;
    this.x = docX - px / s;
    this.y = docY - py / s;
    this.apply();
  }

  panByPx(dx: number, dy: number): void {
    this.fitMode = false;
    this.x -= dx / this.scale;
    this.y -= dy / this.scale;
    this.apply();
  }

  toDoc(clientX: number, clientY: number): Pt {
    const rect = this.el.getBoundingClientRect();
    return {
      x: this.x + ((clientX - rect.left) / (rect.width || 1)) * this.w,
      y: this.y + ((clientY - rect.top) / (rect.height || 1)) * this.h,
    };
  }

  private resize(): void {
    // Until the user zooms, the artboard keeps fitting the (possibly still settling) container.
    if (this.fitMode || !Number.isFinite(this.scale) || this.scale <= 0) {
      this.fit();
      return;
    }
    // Otherwise keep the current scale and the centre of the view.
    const cx = this.x + this.w / 2;
    const cy = this.y + this.h / 2;
    const s = this.scale;
    this.w = this.cw / s;
    this.h = this.ch / s;
    this.x = cx - this.w / 2;
    this.y = cy - this.h / 2;
    this.apply();
  }

  private apply(): void {
    this.el.setAttribute('viewBox', `${this.x} ${this.y} ${this.w} ${this.h}`);
    for (const fn of this.listeners) fn();
  }
}
