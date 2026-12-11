// Pure math and text for the "thinking" ball of squares. No DOM, no obsidian.
// Squares sit loosely inside a unit ball, tumble in 3D, and are projected with a simple perspective.
import type { EngineEvent } from '../engine/types';

export const MAX_GROWTH = 1.35;
export const FLY_MS = 1400;
export const TONE_LEVELS = 7;
const GROWTH_NOTES = 60;
const POP_MS = 900;
const FLY_OUT = 0.5;
const FLY_PEAK = 0.3;
const CAMERA = 3;
const PALETTE_SIZE = 3;
const LIGHT = unit(-0.45, -0.55, -0.7);

function unit(x: number, y: number, z: number): Vec3 {
  const n = Math.hypot(x, y, z);
  return { x: x / n, y: y / n, z: z / n };
}
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

export interface Vec3 { readonly x: number; readonly y: number; readonly z: number }
export interface Square extends Vec3 {
  readonly index: number;
  readonly color: number;
  /** Half-width in ball units. */
  readonly size: number;
  readonly phase: number;
  readonly spin: number;
  /** Distance from the ball centre (0..1). */
  readonly radius: number;
  /** 0..1: how readily this square breaks into a fragment on the far side. */
  readonly frag: number;
}
/** Which square flies out for the n-th note (0-based). */
export function popIndex(n: number, count: number): number {
  return (n * 37) % count;
}

/** Palette colour index (0..2) of the square that flies out for the n-th note. */
export function noteColor(n: number, squares: readonly Square[]): number {
  return squares[popIndex(n, squares.length)]?.color ?? 0;
}

export interface Pop { readonly index: number; readonly at: number }
export interface Drawn {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly angle: number;
  readonly color: number;
  /** Tint step 0 (darkest) to TONE_LEVELS - 1 (lightest). */
  readonly level: number;
  readonly alpha: number;
  /** Larger = nearer; the list is sorted far to near. */
  readonly depth: number;
}
export interface LayoutOptions { readonly notes: number; readonly pops: readonly Pop[]; readonly tumble: boolean }

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Half-width for a quantile u in 0..1: many tiny, some medium, few large. */
export function sizeFor(u: number): number {
  return 0.014 + 0.075 * Math.pow(clamp(u, 0, 1), 3);
}

export function makeSquares(count: number, seed = 7): Square[] {
  const rand = rng(seed);
  const golden = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count;
    const ring = Math.sqrt(1 - y * y);
    const radius = 0.1 + 0.9 * Math.pow(rand(), 1.15);
    return {
      index: i,
      x: Math.cos(i * golden) * ring * radius,
      y: y * radius,
      z: Math.sin(i * golden) * ring * radius,
      color: Math.floor(rand() * PALETTE_SIZE),
      size: sizeFor(rand()) * 1.3 * (0.65 + 0.35 * radius),
      phase: rand() * Math.PI * 2,
      spin: (rand() - 0.5) * 2,
      radius,
      frag: Math.pow(rand(), 2),
    };
  });
}

export function rotateXY(p: Vec3, ax: number, ay: number): Vec3 {
  const cy = Math.cos(ay), sy = Math.sin(ay);
  const x1 = p.x * cy + p.z * sy;
  const z1 = -p.x * sy + p.z * cy;
  const cx = Math.cos(ax), sx = Math.sin(ax);
  return { x: x1, y: p.y * cx - z1 * sx, z: p.y * sx + z1 * cx };
}

export function project(p: Vec3, camera = CAMERA): { x: number; y: number; scale: number } {
  const scale = camera / (camera + p.z);
  return { x: p.x * scale, y: p.y * scale, scale };
}

export function growth(notes: number): number {
  return 1 + (MAX_GROWTH - 1) * (Math.min(Math.max(notes, 0), GROWTH_NOTES) / GROWTH_NOTES);
}

/** 1 right after a note lands, easing to 0. */
export function popBoost(ageMs: number): number {
  if (ageMs <= 0) return 1;
  if (ageMs >= POP_MS) return 0;
  const k = 1 - ageMs / POP_MS;
  return k * k;
}

/** Outward fly distance factor 0..1 for a square `ageMs` after its note: quick ease-out, slow ease back. */
export function flyOut(ageMs: number): number {
  if (ageMs <= 0 || ageMs >= FLY_MS) return 0;
  const k = ageMs / FLY_MS;
  if (k < FLY_PEAK) {
    const u = k / FLY_PEAK;
    return 1 - Math.pow(1 - u, 3);
  }
  const u = (k - FLY_PEAK) / (1 - FLY_PEAK);
  return 0.5 + 0.5 * Math.cos(Math.PI * u);
}

/** Light and depth to look: `lit` is the facing towards the light (-1..1), `z` the rotated depth (+ far). */
export function shade(lit: number, z: number): { tone: number; alpha: number } {
  const l = clamp(lit, -1, 1);
  const zf = clamp(z, -1.4, 1.4);
  return {
    tone: clamp(0.95 * l - 0.12 * zf, -1, 1),
    alpha: clamp(0.66 - 0.32 * zf + 0.12 * l, 0.2, 1),
  };
}

export function toneLevel(tone: number): number {
  return clamp(Math.round(((clamp(tone, -1, 1) + 1) / 2) * (TONE_LEVELS - 1)), 0, TONE_LEVELS - 1);
}

/** 0..1: how much a far-side fragment-prone square has broken off. 0 on the near half. */
export function dissolve(z: number, frag: number): number {
  const far = clamp((z - 0.15) / 0.75, 0, 1);
  return clamp(far * far * (3 - 2 * far) * clamp(frag, 0, 1) * 1.5, 0, 1);
}

export function parseColor(css: string): [number, number, number] | null {
  const t = css.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
  if (hex) {
    const h = hex[1] ?? '';
    const f = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
    return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
  }
  const m = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(t);
  return m ? [Math.round(Number(m[1])), Math.round(Number(m[2])), Math.round(Number(m[3]))] : null;
}

/** Mix towards white (tone > 0) or black (tone < 0). */
export function tintColor(rgb: readonly [number, number, number], tone: number): string {
  const k = clamp(tone, -1, 1);
  const [target, amount] = k >= 0 ? [255, k * 0.6] : [0, -k * 0.5];
  const mix = (c: number): number => Math.round(c + (target - c) * amount);
  return `rgb(${mix(rgb[0])},${mix(rgb[1])},${mix(rgb[2])})`;
}

/** Positions for one frame at time `t` (ms), sorted far to near. Same input, same output. */
export function layout(squares: readonly Square[], t: number, o: LayoutOptions): Drawn[] {
  const ax = o.tumble ? t * 0.00017 : 0.45;
  const ay = o.tumble ? t * 0.00028 : 0.8;
  const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
  const g = growth(o.notes) * (o.tumble ? 1 + 0.025 * Math.sin(t * 0.0007) : 1);
  const popAt = new Map(o.pops.map((p) => [p.index, p.at]));
  const out = squares.map((s): Drawn => {
    const age = popAt.has(s.index) ? t - (popAt.get(s.index) ?? 0) : Infinity;
    const boost = popBoost(age);
    const fly = flyOut(age);
    const flying = age >= 0 && age < FLY_MS;
    const w = o.tumble ? t * 0.0004 + s.phase * 3 : 0;
    const wobble = o.tumble ? 0.035 : 0;
    const bx = s.x + wobble * Math.sin(w), by = s.y + wobble * Math.sin(w * 1.3 + 1), bz = s.z + wobble * Math.sin(w * 0.9 + 2);
    const x1 = bx * cy + bz * sy;
    const z1 = -bx * sy + bz * cy;
    const ux = x1, uy = by * cx - z1 * sx, uz = by * sx + z1 * cx;
    const len = Math.hypot(ux, uy, uz) || 1;
    const diss = o.tumble && !flying ? dissolve(uz * g, s.frag) : 0;
    const lift = 1 + FLY_OUT * fly + 0.35 * diss;
    const k = g * (1 + 0.35 * boost) * lift;
    const p = project({ x: ux * k, y: uy * k, z: uz * k });
    const sh = shade((ux * LIGHT.x + uy * LIGHT.y + uz * LIGHT.z) / len, uz * g);
    const lit = flying || boost > 0;
    return {
      index: s.index,
      x: p.x,
      y: p.y,
      size: s.size * p.scale * (1 + boost) * (1 - 0.6 * diss),
      angle: s.phase + (o.tumble ? s.spin * t * 0.0009 : 0),
      color: s.color,
      level: lit ? TONE_LEVELS - 1 : toneLevel(sh.tone),
      alpha: lit ? 1 : sh.alpha * (1 - 0.55 * diss),
      depth: -uz * g,
    };
  });
  return out.sort((a, b) => a.depth - b.depth);
}

const SKILL_READ = 'Reading vaultcraft instructions';

/** True when a "Reading <path>" line points inside the skill folder. */
function readsSkill(text: string, skillDir: string): boolean {
  const dir = skillDir.replace(/[\\/]+$/, '');
  const target = text.replace(READING_VERB, '');
  return dir !== '' && (target === dir || target.startsWith(`${dir}/`) || target.startsWith(`${dir}\\`));
}

const READING_VERB = /^\S+\s+/;
const READING = /^(reading|opening|scanning|parsing|extracting)\s+\S/i;
const WRITING = /^(writing|editing)\s+(\S.*)$/i;

/** The newest meaningful action after an event; `prev` stays when the event says nothing. */
const HIDDEN = /(^|\/)\./;

export function actionFor(e: EngineEvent, prev: string, skillDir?: string): string {
  if (e.kind === 'say') return prev;
  if (e.kind === 'file' && HIDDEN.test(e.path)) return prev;
  if (e.kind === 'file') return `Writing ${e.path.slice(e.path.lastIndexOf('/') + 1)}`;
  if (e.kind === 'log') {
    const text = e.text.trim();
    const w = WRITING.exec(text);
    if (w && HIDDEN.test(w[2] ?? '')) return prev;
    if (w) return `${w[1] ?? 'Writing'} ${(w[2] ?? '').slice((w[2] ?? '').lastIndexOf('/') + 1)}`;
    if (!READING.test(text)) return prev;
    if (skillDir && readsSkill(text, skillDir)) return SKILL_READ;
    return text.replace(/(\S+\/)+/g, '');
  }
  return prev === '' || prev === INITIAL_ACTION ? e.label : prev;
}

/** Where a square sits on the canvas: centre clamped so the whole (rotated) square stays inside. */
export function place(d: Drawn, R: number, w: number, h: number): { cx: number; cy: number; half: number } {
  const half = d.size * R;
  const reach = half * Math.SQRT2;
  const clamp = (v: number, size: number): number => (size < reach * 2 ? size / 2 : Math.min(Math.max(v, reach), size - reach));
  return { cx: clamp(w / 2 + d.x * R, w), cy: clamp(h / 2 + d.y * R, h), half };
}

/** The status line once a run has ended: only a failure has one; done and stopped say it all in the meta line. */
export function finalLine(status: 'done' | 'failed' | 'cancelled'): string {
  return status === 'failed' ? 'Build failed' : '';
}

const noteCount = (n: number): string => `${n} ${n === 1 ? 'note' : 'notes'}`;

/** The one line under the animation: elapsed time and notes written, worded per state. */
export function metaLine(status: 'running' | 'done' | 'failed' | 'cancelled', elapsedMs: number, notes: number): string {
  const time = formatElapsed(elapsedMs);
  switch (status) {
    case 'running': return `Thinking ${time} \u00b7 ${noteCount(notes)} written`;
    case 'done': return `${noteCount(notes)} in ${time}`;
    case 'cancelled': return `Stopped after ${time}. ${noteCount(notes)} written.`;
    case 'failed': return `Failed after ${time}. ${noteCount(notes)} written.`;
  }
}

export const INITIAL_ACTION = 'Starting...';

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(max - 3, 0))}...`;
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
