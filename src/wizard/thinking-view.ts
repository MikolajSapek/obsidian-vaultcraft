// Canvas "thinking" ball of squares plus one status line. Mount into any container; destroy() frees it.
import type { RunStatus } from './run-state';
import {
  FLY_MS, TONE_LEVELS, layout, makeSquares, noteColor, parseColor, place, popIndex, tintColor, type Pop,
} from './thinking-model';

export interface ThinkingInput {
  readonly status: RunStatus;
  readonly notes: number;
  readonly phase: string;
}

const SQUARES = 420;
const MAX_DPR = 2;
/** Classes in thinking.css that carry the theme colours; read back from computed style. */
const PALETTE_CLASSES = ['vaultcraft-probe-accent', 'vaultcraft-probe-cyan', 'vaultcraft-probe-green'] as const;
const NEUTRAL_RGB: readonly [number, number, number] = [136, 136, 136];
const NEUTRAL = tintColor(NEUTRAL_RGB, 0);
const MAX_FRAME_MS = 100;
const POP_KEEP_MS = FLY_MS + 100;

export class ThinkingView {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly srEl: HTMLElement;
  private readonly squares = makeSquares(SQUARES);
  /** palette[color][level]: base colours and their lighter/darker tints, built once. */
  private readonly palette: string[][];
  private dpr = 1;
  private readonly resize: ResizeObserver;
  private readonly seenObserver: IntersectionObserver | null;
  private readonly motion: MediaQueryList;
  private readonly abort = new AbortController();
  private pops: Pop[] = [];
  private input: ThinkingInput | null = null;
  private notesSeen = 0;
  private clock = 0;
  private lastTs: number | null = null;
  private raf = 0;
  private visible = true;
  private lastPhase = '';
  private w = 0;
  private h = 0;
  private destroyed = false;

  /** The window this view lives in (a popout window has its own timers and media queries). */
  private get win(): Window { return this.root.win; }

  constructor(parent: HTMLElement) {
    this.root = parent.createDiv({ cls: 'vaultcraft-thinking' });
    this.canvas = this.root.createEl('canvas', { cls: 'vaultcraft-thinking-canvas', attr: { role: 'img' } });
    this.ctx = this.canvas.getContext('2d');
    this.srEl = this.root.createDiv({ cls: 'vaultcraft-sr', attr: { role: 'status', 'aria-live': 'polite' } });
    this.palette = this.readPalette();
    this.motion = this.win.matchMedia('(prefers-reduced-motion: reduce)');
    this.motion.addEventListener('change', () => this.refresh(), { signal: this.abort.signal });
    this.root.doc.addEventListener('visibilitychange', () => this.refresh(), { signal: this.abort.signal });
    // Fit on the next frame: resizing the canvas bitmap inside the observer callback re-triggers it.
    this.resize = new ResizeObserver(() => { this.win.requestAnimationFrame(() => { if (!this.destroyed) this.fit(); }); });
    this.resize.observe(this.canvas);
    this.seenObserver = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      this.visible = entries.some((e) => e.isIntersecting);
      this.refresh();
    });
    this.seenObserver?.observe(this.canvas);
    this.fit();
  }

  sync(input: ThinkingInput): void {
    if (this.destroyed) return;
    // A new run starts again from zero notes: forget the old pops so the first notes fly out again.
    if (input.notes < this.notesSeen) { this.notesSeen = 0; this.pops = []; }
    const now = this.clock;
    for (let n = this.notesSeen; n < input.notes && n < this.notesSeen + SQUARES; n++) {
      this.pops.push({ index: popIndex(n, SQUARES), at: now });
    }
    this.notesSeen = Math.max(this.notesSeen, input.notes);
    this.input = input;
    this.canvas.setAttribute('aria-label', `Building your vault: ${input.notes} ${input.notes === 1 ? 'note' : 'notes'} written`);
    if (input.phase !== this.lastPhase) {
      this.lastPhase = input.phase;
      this.srEl.setText(input.phase);
    }
    this.refresh();
  }

  /** Tint of the square that flies out for the n-th note (0-based), as a CSS colour. Same palette as the canvas. */
  tintFor(n: number): string {
    return this.tintOfColor(noteColor(n, this.squares));
  }

  /** Lightest tint of palette colour 0 (accent), 1 (cyan) or 2 (green). */
  tintOfColor(color: number): string {
    return this.palette[color]?.[TONE_LEVELS - 1] ?? NEUTRAL;
  }

  destroy(): void {
    this.destroyed = true;
    this.stopLoop();
    this.abort.abort();
    this.resize.disconnect();
    this.seenObserver?.disconnect();
    this.root.remove();
  }

  private readPalette(): string[][] {
    const out = PALETTE_CLASSES.map((cls) => {
      const probe = this.root.createDiv({ cls });
      const rgb = parseColor(getComputedStyle(probe).color) ?? NEUTRAL_RGB;
      probe.remove();
      return Array.from({ length: TONE_LEVELS }, (_, l) => tintColor(rgb, (l / (TONE_LEVELS - 1)) * 2 - 1));
    });
    return out;
  }

  private fit(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(this.win.devicePixelRatio || 1, MAX_DPR);
    this.dpr = dpr;
    this.w = Math.max(1, Math.round(rect.width));
    this.h = Math.max(1, Math.round(rect.height));
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  /** Start or stop the loops to match the state: animate only while running, visible and motion is allowed. */
  private refresh(): void {
    const running = this.input?.status === 'running';
    const animate = running && !this.motion.matches && this.visible && !this.root.doc.hidden && this.root.isConnected;
    if (animate && this.raf === 0) {
      this.lastTs = null;
      this.raf = this.win.requestAnimationFrame((ts) => this.frame(ts));
    } else if (!animate) {
      this.stopRaf();
    }
    this.draw();
  }

  private frame(ts: number): void {
    this.raf = 0;
    if (this.destroyed) return;
    if (this.lastTs !== null) this.clock += Math.min(ts - this.lastTs, MAX_FRAME_MS);
    this.lastTs = ts;
    this.pops = this.pops.filter((p) => this.clock - p.at < POP_KEEP_MS);
    this.draw();
    this.raf = this.win.requestAnimationFrame((t) => this.frame(t));
  }

  private stopRaf(): void {
    if (this.raf !== 0) this.win.cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private stopLoop(): void {
    this.stopRaf();
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.w, this.h);
    const reduced = this.motion.matches;
    const status = this.input?.status ?? 'running';
    const notes = this.input?.notes ?? 0;
    const R = Math.min(this.w, this.h) / 2 / 1.4;
    const pops = status === 'running' ? this.pops : [];
    for (const d of layout(this.squares, reduced ? 0 : this.clock, { notes, pops, tumble: !reduced })) {
      const { cx, cy, half } = place(d, R, this.w, this.h);
      const c = Math.cos(d.angle) * this.dpr, sn = Math.sin(d.angle) * this.dpr;
      ctx.setTransform(c, sn, -sn, c, cx * this.dpr, cy * this.dpr);
      ctx.globalAlpha = d.alpha;
      ctx.fillStyle = this.palette[d.color]?.[d.level] ?? NEUTRAL;
      ctx.fillRect(-half, -half, half * 2, half * 2);
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
  }
}
