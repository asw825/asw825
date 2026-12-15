import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { ANTICIPATION_MS, clamp, lerp, randRange } from '../core/timing';
import { t } from '../i18n';
import { FONT, theme } from '../ui/theme';
import { cheer, speak } from '../ui/voice';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

// ---------------------------------------------------------------------------
// The opponent figure (the same drawing code lives in shotTiming.ts on purpose).
// Figure units: the ground is y = 0, a standing wrestler is about 190 units tall.
// ---------------------------------------------------------------------------
type V = [number, number];

interface Pose {
  hip: number; // hip height, 1 = standing, 0.4 = fully dropped
  lean: number; // forward lean: -0.3 upright .. 1 folded over
  sc: number; // apparent size (closer = larger)
  ox: number; // sideways offset of the whole figure (figure units)
  oy: number; // ground offset as a fraction of the canvas height
  shift: number; // hips sideways relative to the feet
  tilt: number; // shoulders sideways relative to the hips
  ld: number; // side of the lead leg on screen: -1 left, 1 right
  step: number; // lead foot forward (1) .. back (-1)
  lift: number; // lead foot lifted off the floor
  wt: number; // weight on the lead leg
  elb: number; // 0 elbows down, 1 elbows up and out
  hx0: number; // hand positions are relative to the shoulder centre
  hy0: number;
  hs0: number; // hand size (closer = larger)
  hx1: number;
  hy1: number;
  hs1: number;
  // visual only
  look: number; // head turn: -1 looks to screen left .. 1 to screen right
  gp0: number; // grip of the left / right hand: 0 open .. 1 closed
  gp1: number;
  turn: number; // shoulders turned: -1 left shoulder forward .. 1 right shoulder forward
  fx: number; // lead foot sideways offset (figure units)
  bx: number; // back foot sideways offset
  bl: number; // back heel raised (driving back knee)
  hb: number; // hips pushed back: 0..1
}

const KEYS: (keyof Pose)[] = [
  'hip', 'lean', 'sc', 'ox', 'oy', 'shift', 'tilt', 'ld', 'step', 'lift', 'wt', 'elb',
  'hx0', 'hy0', 'hs0', 'hx1', 'hy1', 'hs1',
  'look', 'gp0', 'gp1', 'turn', 'fx', 'bx', 'bl', 'hb',
];

const ease = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const cl = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);

function mix(a: Pose, b: Pose, k: number): Pose {
  const o = { ...a };
  for (const key of KEYS) o[key] = a[key] + (b[key] - a[key]) * k;
  return o;
}

/** Idle stance: a light bounce, weight shifts and hands working in front, so stillness is never a cue. */
function neutral(t: number, ld: number): Pose {
  const a = Math.sin(t / 760);
  const b = Math.sin(t / 1130 + 1);
  const c = Math.sin(t / 940 + 2.3);
  const bob = Math.sin(t / 215);
  const w1 = Math.sin(t / 330);
  const w2 = Math.sin(t / 290 + 2);
  return {
    hip: 0.96 + 0.015 * b + 0.011 * bob, lean: 0.25 + 0.05 * a, sc: 1, ox: 5 * a, oy: 0, shift: 4 * a, tilt: 3 * b, ld,
    step: 0.45 + 0.1 * c, lift: 0, wt: 0, elb: -0.5,
    hx0: -21 + 3 * b + 2 * w1, hy0: -2 + 3 * a + 2.5 * w2, hs0: 1.1, hx1: 21 - 3 * a - 2 * w2, hy1: 0 + 3 * c + 2.5 * w1, hs1: 1.1,
    look: 0.12 * b, gp0: 0.35 + 0.1 * w2, gp1: 0.35 + 0.1 * w1, turn: 0.2 * a, fx: 0, bx: 0, bl: 0, hb: 0,
  };
}

interface Geo {
  H: V;
  S: V;
  head: V;
  headR: number;
  hipJ: V[]; // [lead, back]
  knee: V[];
  foot: V[];
  shJ: V[]; // [left, right] on screen
  elbow: V[];
  hand: V[];
  hs: number[];
}

function ik(a: V, b: V, l1: number, l2: number, score: (k: V) => number): { k: V; end: V } {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  let d = Math.hypot(dx, dy) || 0.001;
  const cap = l1 + l2 - 0.5;
  let end = b;
  if (d > cap) {
    dx *= cap / d;
    dy *= cap / d;
    d = cap;
    end = [a[0] + dx, a[1] + dy];
  }
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const hh = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const px = a[0] + (dx / d) * along;
  const py = a[1] + (dy / d) * along;
  const k1: V = [px - (dy / d) * hh, py + (dx / d) * hh];
  const k2: V = [px + (dy / d) * hh, py - (dx / d) * hh];
  return { k: score(k1) >= score(k2) ? k1 : k2, end };
}

/** Skeleton: two-bone legs and arms, hips, shoulders and head, in figure units (ground at y = 0). */
/** Share of the knee's sideways bend that is drawn (the rest is toward the viewer). */
const KNEE_SPLAY = 0.42;

function geo(p: Pose): Geo {
  const lead = p.ld;
  const hipY = -80 * p.hip - 8;
  const H: V = [p.shift, hipY];
  const sw = 17 + (1 - p.hip) * 62;
  const footTo: V[] = [
    [lead * sw + p.shift * 0.3 + p.fx, p.step * 15 - p.lift * 14],
    [-lead * sw * 0.9 + p.shift * 0.3 + p.bx, -7 - p.bl * 9],
  ];
  const hipJ: V[] = [
    [H[0] + lead * 11, hipY],
    [H[0] - lead * 11, hipY],
  ];
  const knee: V[] = [];
  const foot: V[] = [];
  for (let i = 0; i < 2; i++) {
    const side = (i === 0 ? 1 : -1) * (lead < 0 ? -1 : 1);
    const r = ik(hipJ[i], footTo[i], 52, 52, (k) => side * k[0]);
    // Seen from the front, a bent knee comes mostly toward the viewer, not out to the side:
    // keep only part of the sideways bend, so the stance reads narrow instead of as a wide squat.
    const midX = (hipJ[i][0] + r.end[0]) / 2;
    knee.push([midX + (r.k[0] - midX) * KNEE_SPLAY, r.k[1]]);
    foot.push(r.end);
  }
  const torso = 64 * (1 - 0.4 * p.lean);
  const S: V = [H[0] + p.tilt, hipY - torso];
  const lean = Math.max(0, p.lean);
  const head: V = [S[0] + p.tilt * 0.4, S[1] - 22 + 7 * lean];
  const headR = 15 * (1 + 0.3 * lean);
  const shJ: V[] = [
    [S[0] - 27, S[1] + 4],
    [S[0] + 27, S[1] + 4],
  ];
  const tgt: V[] = [
    [S[0] + p.hx0, S[1] + p.hy0],
    [S[0] + p.hx1, S[1] + p.hy1],
  ];
  const elbow: V[] = [];
  const hand: V[] = [];
  for (let i = 0; i < 2; i++) {
    const sd = i === 0 ? -1 : 1;
    const r = ik(shJ[i], tgt[i], 36, 36, (k) => k[1] * (1 - 2 * p.elb) + sd * k[0] * 0.8);
    elbow.push(r.k);
    hand.push(r.end);
  }
  return { H, S, head, headR, hipJ, knee, foot, shJ, elbow, hand, hs: [p.hs0, p.hs1] };
}

// ----- drawing ---------------------------------------------------------------
type RGB = [number, number, number];
const rgbOf = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const tint = (a: RGB, b: RGB, k: number, dim = 1): string => {
  const q = cl(k, 0, 1);
  return `rgb(${Math.round((a[0] + (b[0] - a[0]) * q) * dim)},${Math.round((a[1] + (b[1] - a[1]) * q) * dim)},${Math.round((a[2] + (b[2] - a[2]) * q) * dim)})`;
};

const COL = {
  skinFar: rgbOf('#a18c7c'),
  skinNear: rgbOf('#e6d5c7'),
  sing: rgbOf('#2e4a74'),
  singNear: rgbOf('#3e6190'),
  gear: '#243650',
  gearHi: '#4a6688',
  shoe: '#2d3f58',
  shoeHi: '#587394',
  sole: '#d3dce8',
  ink: 'rgba(5,8,12,0.62)',
  shade: 'rgba(24,12,8,0.34)',
  hi: 'rgba(255,255,255,0.2)',
};

/** Smooth closed blob through the points (each point is a control point). */
function blob(ctx: CanvasRenderingContext2D, pts: V[]): void {
  const n = pts.length;
  const mid = (a: V, b: V): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(pts[i], pts[(i + 1) % n]);
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  ctx.closePath();
}

/** A tapered limb segment with a muscle bulge and two-tone shading. */
function tube(ctx: CanvasRenderingContext2D, a: V, b: V, ra: number, rb: number, bulge: number, fill: string, shadeK = 1): void {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 0.001;
  const nx = -dy / len;
  const ny = dx / len;
  const ang = Math.atan2(dy, dx);
  const N = 8;
  const c: V[] = [];
  const r: number[] = [];
  for (let i = 0; i <= N; i++) {
    const q = i / N;
    c.push([a[0] + dx * q, a[1] + dy * q]);
    r.push(ra + (rb - ra) * q + bulge * Math.sin(Math.PI * q));
  }
  const outline = (): void => {
    ctx.beginPath();
    ctx.moveTo(c[0][0] + nx * r[0], c[0][1] + ny * r[0]);
    for (let i = 1; i <= N; i++) ctx.lineTo(c[i][0] + nx * r[i], c[i][1] + ny * r[i]);
    ctx.arc(b[0], b[1], rb, ang + Math.PI / 2, ang - Math.PI / 2, true);
    for (let i = N; i >= 0; i--) ctx.lineTo(c[i][0] - nx * r[i], c[i][1] - ny * r[i]);
    ctx.arc(a[0], a[1], ra, ang - Math.PI / 2, ang - (3 * Math.PI) / 2, true);
    ctx.closePath();
  };
  outline();
  ctx.fillStyle = fill;
  ctx.fill();
  // two-tone: light from the upper left
  const s = nx * -0.45 + ny * -0.9 >= 0 ? 1 : -1;
  ctx.save();
  outline();
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = COL.shade;
  ctx.globalAlpha = shadeK;
  ctx.lineWidth = Math.max(ra, rb) * 1.0;
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const x = c[i][0] - s * nx * r[i] * 0.78;
    const y = c[i][1] - s * ny * r[i] * 0.78;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.strokeStyle = COL.hi;
  ctx.lineWidth = Math.max(ra, rb) * 0.35;
  ctx.beginPath();
  for (let i = 0; i <= N; i++) {
    const x = c[i][0] + s * nx * r[i] * 0.42;
    const y = c[i][1] + s * ny * r[i] * 0.42;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
  outline();
  ctx.strokeStyle = COL.ink;
  ctx.lineWidth = 0.9;
  ctx.stroke();
}

function ball(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, ink = true): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(30,12,6,0.22)');
  ctx.fillStyle = g;
  ctx.fill();
  if (ink) {
    ctx.strokeStyle = COL.ink;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
}

function capsule(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineWidth = r * 2;
  ctx.lineCap = 'round';
  ctx.stroke();
}

/** An open grabbing hand (palm, four fingers, thumb) that closes into a fist as grip -> 1. */
function drawHand(ctx: CanvasRenderingContext2D, c: V, from: V, size: number, grip: number, thumb: number, skin: string): void {
  const ang = Math.atan2(c[1] - from[1], c[0] - from[0]);
  ctx.save();
  ctx.translate(c[0], c[1]);
  ctx.rotate(ang);
  const k = size * 0.88;
  ctx.scale(k, k);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const g = cl(grip, 0, 1);
  const th = thumb; // +1: thumb on the +y side of the local frame
  const ink = COL.ink;
  const lw = 0.95 / k;
  // thumb first when the hand is open (behind the palm), over the palm when it is a fist
  const drawThumb = (): void => {
    const a0 = th * (0.95 - 0.55 * g);
    const bx = -1.5 + 1 * g;
    const by = th * 4.2;
    const lx = bx + Math.cos(a0) * (6.8 - 2.3 * g);
    const ly = by + Math.sin(a0) * (6.8 - 2.3 * g) * (1 - 0.25 * g) - (th * 1.5 * g);
    ctx.strokeStyle = ink;
    capsule(ctx, bx, by, lx, ly, 2.45 + 0.15 * lw);
    ctx.strokeStyle = skin;
    capsule(ctx, bx, by, lx, ly, 2.45 - 0.5 * lw);
  };
  if (g < 0.55) drawThumb();
  // palm
  ctx.beginPath();
  ctx.roundRect(-5.6, -5.4, 10.4, 10.8, 3.2);
  ctx.fillStyle = skin;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw;
  ctx.stroke();
  // fingers
  const lens = [6.2, 7.6, 7.2, 5.6];
  for (let i = 0; i < 4; i++) {
    const idx = th > 0 ? i : 3 - i; // index finger on the thumb side
    const y0 = (i - 1.5) * 2.9 * (1 - 0.1 * g);
    const spread = (i - 1.5) * 0.17 * (1 - g);
    const L = lens[idx] * (1 - 0.66 * g);
    const x0 = 4.3 - 3.2 * g;
    const x1 = x0 + Math.cos(spread) * L;
    const y1 = y0 + Math.sin(spread) * L * 1.0;
    ctx.strokeStyle = ink;
    capsule(ctx, x0, y0, x1, y1, 1.62 + 0.55 * g + 0.4 * lw);
    ctx.strokeStyle = skin;
    capsule(ctx, x0, y0, x1, y1, 1.62 + 0.55 * g - 0.5 * lw);
  }
  if (g >= 0.55) {
    // knuckle row of the fist
    ctx.fillStyle = COL.hi;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(2.0 - 1.2 * g, (i - 1.5) * 2.8, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
    drawThumb();
  }
  // palm shading
  ctx.fillStyle = COL.shade;
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  ctx.ellipse(-3.5, -th * 2.5, 2.2, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Shoe (wrestling boot): sole, upper and ankle collar, pointing out and toward the viewer. */
function drawShoe(ctx: CanvasRenderingContext2D, foot: V, knee: V, out: number, near: number, toeDown: number, scale: number): void {
  const dx = knee[0] - foot[0];
  const dy = knee[1] - foot[1];
  const dl = Math.hypot(dx, dy) || 1;
  const ank: V = [foot[0] + (dx / dl) * 7.5 * scale, foot[1] + (dy / dl) * 7.5 * scale];
  const heel: V = [foot[0] - out * 2.5 * scale, foot[1] - 4.2 * scale + toeDown * 3];
  const fw = 0.5 + 0.5 * near;
  const toe: V = [foot[0] + out * (10.5 - 3.5 * near) * scale, foot[1] + (1.2 + 6.5 * fw) * scale];
  const sole = (v: V): V => [v[0], v[1] + 2.4 * scale];
  const hs = sole(heel);
  const ts = sole(toe);
  tube(ctx, hs, ts, 5.6 * scale, 5.1 * scale, 0, COL.sole, 0.5);
  tube(ctx, heel, toe, 5.5 * scale, 4.7 * scale, 0.5 * scale, COL.shoe);
  // laces / tongue
  ctx.strokeStyle = COL.shoeHi;
  ctx.lineWidth = 1.5 * scale;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ank[0] + (toe[0] - ank[0]) * 0.12, ank[1] + 1.5);
  ctx.lineTo(toe[0] + (ank[0] - toe[0]) * 0.28, toe[1] - 2.6 * scale);
  ctx.stroke();
  // ankle collar
  ball(ctx, ank[0], ank[1] + 1.2 * scale, 5.0 * scale, COL.shoe);
}

function drawHead(
  ctx: CanvasRenderingContext2D, c: V, R: number, pit: number, look: number, skin: string, skinDark: string,
): void {
  const rx = R * 0.8;
  const ry = R;
  const lk = look * 0.3 * rx;
  // ears behind the gear
  const earY = c[1] + ry * 0.12;
  const eFront = (side: number): number => 0.72 + 0.28 * (look * -side > 0 ? 1 : 0.35);
  for (const sd of [-1, 1]) {
    const ex = c[0] + sd * rx * 0.97 * (1 - 0.1 * Math.abs(look)) + lk * 0.35;
    ctx.beginPath();
    ctx.ellipse(ex, earY, rx * 0.2 * eFront(sd), ry * 0.26, 0, 0, Math.PI * 2);
    ctx.fillStyle = skinDark;
    ctx.fill();
    ctx.strokeStyle = COL.ink;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  // skull and face
  ctx.beginPath();
  ctx.moveTo(c[0] - rx, c[1] - ry * 0.05);
  ctx.bezierCurveTo(c[0] - rx, c[1] - ry * 1.12, c[0] + rx, c[1] - ry * 1.12, c[0] + rx, c[1] - ry * 0.05);
  ctx.bezierCurveTo(c[0] + rx, c[1] + ry * 0.62, c[0] + rx * 0.5, c[1] + ry, c[0], c[1] + ry);
  ctx.bezierCurveTo(c[0] - rx * 0.5, c[1] + ry, c[0] - rx, c[1] + ry * 0.62, c[0] - rx, c[1] - ry * 0.05);
  ctx.closePath();
  ctx.fillStyle = skin;
  ctx.fill();
  ctx.save();
  ctx.clip();
  // jaw shade and side shading
  const gr = ctx.createLinearGradient(c[0] - rx, 0, c[0] + rx, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0.14)');
  gr.addColorStop(0.5, 'rgba(0,0,0,0)');
  gr.addColorStop(1, 'rgba(30,12,6,0.3)');
  ctx.fillStyle = gr;
  ctx.fillRect(c[0] - rx, c[1] - ry * 1.2, rx * 2, ry * 2.4);
  ctx.fillStyle = 'rgba(30,12,6,0.26)';
  ctx.beginPath();
  ctx.ellipse(c[0] + lk * 0.3, c[1] + ry * 1.12, rx * 1.1, ry * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  // face features fade as the head drops
  const fa = cl(1 - pit * 1.15, 0, 1);
  const edge = c[1] - ry * 0.34 + ry * 0.95 * pit; // lower edge of the headgear
  if (fa > 0.02) {
    ctx.globalAlpha = fa;
    const ey = edge + ry * 0.3;
    // brow shadow
    ctx.fillStyle = 'rgba(30,12,6,0.4)';
    ctx.beginPath();
    ctx.ellipse(c[0] + lk, edge + ry * 0.12, rx * 0.78, ry * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
    // eyes
    ctx.fillStyle = 'rgba(15,8,5,0.82)';
    for (const sd of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(c[0] + lk * 1.15 + sd * rx * 0.36, ey, rx * 0.15, ry * 0.07, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // nose
    ctx.strokeStyle = 'rgba(40,18,10,0.55)';
    ctx.lineWidth = Math.max(0.9, rx * 0.11);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c[0] + lk * 1.3, ey);
    ctx.lineTo(c[0] + lk * 1.5 + rx * 0.06, ey + ry * 0.36);
    ctx.stroke();
    ctx.fillStyle = 'rgba(40,18,10,0.5)';
    ctx.beginPath();
    ctx.ellipse(c[0] + lk * 1.5, ey + ry * 0.42, rx * 0.2, ry * 0.06, 0, 0, Math.PI * 2);
    ctx.fill();
    // mouth
    ctx.strokeStyle = 'rgba(40,14,10,0.5)';
    ctx.lineWidth = Math.max(0.8, rx * 0.08);
    ctx.beginPath();
    ctx.moveTo(c[0] + lk * 1.2 - rx * 0.2, ey + ry * 0.66);
    ctx.lineTo(c[0] + lk * 1.2 + rx * 0.2, ey + ry * 0.66);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // headgear cap
  ctx.beginPath();
  ctx.moveTo(c[0] - rx * 1.2, c[1] - ry * 1.3);
  ctx.lineTo(c[0] + rx * 1.2, c[1] - ry * 1.3);
  ctx.lineTo(c[0] + rx * 1.2, edge + ry * 0.12);
  ctx.quadraticCurveTo(c[0] + lk * 0.6, edge + ry * 0.2 + ry * 0.06, c[0] - rx * 1.2, edge + ry * 0.12);
  ctx.closePath();
  ctx.fillStyle = COL.gear;
  ctx.fill();
  ctx.strokeStyle = COL.gearHi;
  ctx.lineWidth = 0.9;
  ctx.stroke();
  // sheen and seam
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = Math.max(1, rx * 0.2);
  ctx.beginPath();
  ctx.arc(c[0] + lk * 0.5, c[1] + ry * 0.1, rx * 0.74, Math.PI * 1.12, Math.PI * 1.46);
  ctx.stroke();
  ctx.strokeStyle = COL.gearHi;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(c[0] + lk * 0.5, c[1] - ry * 1.1);
  ctx.quadraticCurveTo(c[0] + lk * 0.8, c[1] - ry * 0.5, c[0] + lk * 0.6, edge + ry * 0.12);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(c[0] - rx, c[1] - ry * 0.05);
  ctx.bezierCurveTo(c[0] - rx, c[1] - ry * 1.12, c[0] + rx, c[1] - ry * 1.12, c[0] + rx, c[1] - ry * 0.05);
  ctx.bezierCurveTo(c[0] + rx, c[1] + ry * 0.62, c[0] + rx * 0.5, c[1] + ry, c[0], c[1] + ry);
  ctx.bezierCurveTo(c[0] - rx * 0.5, c[1] + ry, c[0] - rx, c[1] + ry * 0.62, c[0] - rx, c[1] - ry * 0.05);
  ctx.closePath();
  ctx.strokeStyle = COL.ink;
  ctx.lineWidth = 1;
  ctx.stroke();
  // ear guards over the ears
  for (const sd of [-1, 1]) {
    const ex = c[0] + sd * rx * 0.97 * (1 - 0.1 * Math.abs(look)) + lk * 0.35;
    const vis = look * -sd > 0 ? 1 : 0.7;
    ctx.beginPath();
    ctx.ellipse(ex, earY, rx * 0.3 * vis, ry * 0.34, 0, 0, Math.PI * 2);
    ctx.fillStyle = COL.gear;
    ctx.fill();
    ctx.strokeStyle = COL.gearHi;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(ex, earY, rx * 0.13 * vis, ry * 0.17, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(5,8,12,0.55)';
    ctx.fill();
  }
  // chin strap
  if (fa > 0.3) {
    ctx.strokeStyle = COL.gearHi;
    ctx.globalAlpha = fa * 0.8;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(c[0] - rx * 0.98 + lk * 0.35, earY + ry * 0.3);
    ctx.quadraticCurveTo(c[0] + lk * 0.4, c[1] + ry * 1.12, c[0] + rx * 0.98 + lk * 0.35, earY + ry * 0.3);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}

function drawFigure(ctx: CanvasRenderingContext2D, g: Geo, p: Pose, u: number, cx: number, gy: number): void {
  ctx.save();
  ctx.translate(cx + p.ox * u, gy);
  ctx.scale(u * p.sc, u * p.sc);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const lean = cl(p.lean, -0.3, 1);
  const pit = cl((p.lean - 0.2) / 0.8, 0, 1);
  const hbk = 1 - 0.12 * cl(p.hb, 0, 1);
  const nearArm = p.ld < 0 ? 0 : 1;
  const nearLeg = 0; // index 0 is the lead leg
  const armDepth = [g.hs[0] + (nearArm === 0 ? 0.3 : 0), g.hs[1] + (nearArm === 1 ? 0.3 : 0)];
  const armNear = (i: number): number => cl((armDepth[i] - 0.9) / 1.3, 0, 1);
  const skinAt = (k: number): string => tint(COL.skinFar, COL.skinNear, k);

  // ground shadow: wider when he drops, darker under the feet
  {
    const wide = 64 + (1 - p.hip) * 58 + Math.max(0, p.sc - 1) * 20;
    const cxs = g.H[0] * 0.5 + (g.foot[0][0] + g.foot[1][0]) * 0.25;
    const sg = ctx.createRadialGradient(cxs, 3, 4, cxs, 3, wide);
    sg.addColorStop(0, 'rgba(0,0,0,0.62)');
    sg.addColorStop(0.65, 'rgba(0,0,0,0.38)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.translate(0, 3);
    ctx.scale(1, 0.15);
    ctx.translate(0, -3);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(cxs, 3, wide, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // legs: back leg first (far, darker), then the lead leg
  const legs = [1, 0];
  for (const i of legs) {
    const near = i === nearLeg ? 1 : 0.15;
    const sk = skinAt(near * 0.85 + (i === nearLeg ? 0.15 * p.wt : 0));
    const hipJ = g.hipJ[i];
    const knee = g.knee[i];
    const foot = g.foot[i];
    const out = i === 0 ? p.ld : -p.ld;
    const sz = (i === nearLeg ? 1.08 + 0.06 * p.wt + 0.05 * Math.max(0, p.step) : 0.94) * hbk;
    const dxk = foot[0] - knee[0];
    const dyk = foot[1] - knee[1];
    const dk = Math.hypot(dxk, dyk) || 1;
    const ankle: V = [foot[0] - (dxk / dk) * 7.5, foot[1] - (dyk / dk) * 7.5];
    const toeDown = i === 1 ? cl(p.bl, 0, 1) : cl(p.lift, 0, 1);
    drawShoe(ctx, foot, knee, out, near, toeDown, sz);
    tube(ctx, knee, ankle, 9.2 * sz, 5 * sz, 2.6 * sz, sk);
    // thigh, then the knee
    tube(ctx, hipJ, knee, 15 * sz, 9.6 * sz, 1.4 * sz, sk);
    ball(ctx, knee[0], knee[1], 7.6 * sz, sk);
    ctx.fillStyle = COL.hi;
    ctx.beginPath();
    ctx.ellipse(knee[0] - 1.2, knee[1] - 1.8, 3 * sz, 2.3 * sz, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // torso: skin base, singlet, details
  {
    const S = g.S;
    const H = g.H;
    const TL = H[1] - S[1];
    const ctr = (f: number): V => [S[0] + (H[0] - S[0]) * f, S[1] + TL * f];
    const prof = (f: number): number => {
      // half-width of the trunk, shoulder line to hips
      const pts = [28, 26.5, 23.5, 20, 17.5, 20.5];
      const q = f * 5;
      const i = Math.min(4, Math.floor(q));
      return pts[i] + (pts[i + 1] - pts[i]) * (q - i);
    };
    const nby = S[1] - 13 - 4 * Math.max(0, lean);
    const tn = p.turn;
    const sk = skinAt(0.55);
    // skin base: neck base, trapezius, shoulders, trunk
    const left: V[] = [];
    const right: V[] = [];
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const c = ctr(f);
      const wgt = prof(f);
      left.push([c[0] - wgt, c[1] + 4 * (1 - f)]);
      right.push([c[0] + wgt, c[1] + 4 * (1 - f)]);
    }
    const crotch: V = [H[0], H[1] + 15];
    const pts: V[] = [
      [S[0] - 9, nby], [S[0] - 18, S[1] - 6], [S[0] - 27, S[1] + 2.5],
      ...left.slice(1), [H[0] - 17, H[1] + 9], crotch, [H[0] + 17, H[1] + 9],
      ...right.slice(1).reverse(), [S[0] + 27, S[1] + 2.5], [S[0] + 18, S[1] - 6], [S[0] + 9, nby],
    ];
    ctx.beginPath();
    blob(ctx, pts);
    ctx.fillStyle = sk;
    ctx.fill();
    ctx.strokeStyle = COL.ink;
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // singlet over the trunk
    const mid = (f: number): V => ctr(f);
    const scoop = S[1] + 14 + 4 * (1 - lean);
    const sx = S[0] + tn * 3;
    ctx.beginPath();
    ctx.moveTo(S[0] - 23.5, S[1] + 2.2);
    ctx.lineTo(sx - 12.5, S[1] - 6.2);
    ctx.quadraticCurveTo(sx - 12, scoop, sx, scoop + 1.5);
    ctx.quadraticCurveTo(sx + 12, scoop, sx + 12.5, S[1] - 6.2);
    ctx.lineTo(S[0] + 23.5, S[1] + 2.2);
    for (let i = 1; i <= 5; i++) {
      const f = i / 5;
      const c = mid(f);
      ctx.lineTo(c[0] + prof(f) + 0.6, c[1] + 4 * (1 - f) * 0.4);
    }
    ctx.quadraticCurveTo(H[0] + 20, H[1] + 10, crotch[0], crotch[1] + 0.5);
    ctx.quadraticCurveTo(H[0] - 20, H[1] + 10, left[5][0] - 0.6, left[5][1] - 1);
    for (let i = 4; i >= 1; i--) {
      const f = i / 5;
      const c = mid(f);
      ctx.lineTo(c[0] - prof(f) - 0.6, c[1] + 4 * (1 - f) * 0.4);
    }
    ctx.closePath();
    const sg = ctx.createLinearGradient(S[0] - 26, 0, S[0] + 26, 0);
    const sc0 = tint(COL.sing, COL.singNear, 0.1);
    const sc1 = tint(COL.sing, COL.singNear, 0.75);
    sg.addColorStop(0, tint(COL.sing, COL.sing, 0, 0.8));
    sg.addColorStop(0.3, sc1);
    sg.addColorStop(0.55, sc0);
    sg.addColorStop(1, tint(COL.sing, COL.sing, 0, 0.7));
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.strokeStyle = COL.ink;
    ctx.lineWidth = 0.9;
    ctx.stroke();
    // side panels, waist seam
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(190,215,245,0.28)';
    ctx.lineWidth = 1.3;
    for (const sd of [-1, 1]) {
      ctx.beginPath();
      for (let i = 1; i <= 5; i++) {
        const f = i / 5;
        const c = mid(f);
        const x = c[0] + sd * (prof(f) - 3.4);
        const y = c[1] + 4 * (1 - f) * 0.4;
        if (i === 1) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // chest shade under the pecs, belly shade
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    ctx.ellipse(mid(0.95)[0], mid(0.95)[1] + 6, 20, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // chest: pecs and sternum on the skin above the scoop
    ctx.strokeStyle = 'rgba(40,18,10,0.35)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(sx, scoop - 6);
    ctx.lineTo(sx, scoop + 0.5);
    ctx.stroke();
    ctx.fillStyle = COL.hi;
    ctx.beginPath();
    ctx.ellipse(sx - 7, S[1] + 1.5, 6, 3, -0.2, 0, Math.PI * 2);
    ctx.fill();
    // collar bones
    ctx.strokeStyle = 'rgba(40,18,10,0.28)';
    ctx.beginPath();
    ctx.moveTo(sx - 11, S[1] - 4);
    ctx.quadraticCurveTo(sx - 5, S[1] - 1, sx - 1, S[1] - 3);
    ctx.moveTo(sx + 11, S[1] - 4);
    ctx.quadraticCurveTo(sx + 5, S[1] - 1, sx + 1, S[1] - 3);
    ctx.stroke();
  }

  // singlet leg openings, cut high on the thigh
  for (const i of [1, 0]) {
    const sz = (i === nearLeg ? 1.08 : 0.94) * hbk;
    const a = g.hipJ[i];
    const k = g.knee[i];
    const e: V = [a[0] + (k[0] - a[0]) * 0.3, a[1] + (k[1] - a[1]) * 0.3];
    tube(ctx, [a[0], a[1] - 3], e, 16.2 * sz, 15 * sz, 0, tint(COL.sing, COL.singNear, i === nearLeg ? 0.55 : 0.1));
    ctx.strokeStyle = 'rgba(190,215,245,0.4)';
    ctx.lineWidth = 1.2;
    const dx = k[0] - a[0];
    const dy = k[1] - a[1];
    const dl = Math.hypot(dx, dy) || 1;
    ctx.beginPath();
    ctx.moveTo(e[0] - (dy / dl) * 15 * sz, e[1] + (dx / dl) * 15 * sz);
    ctx.lineTo(e[0] + (dy / dl) * 15 * sz, e[1] - (dx / dl) * 15 * sz);
    ctx.stroke();
  }

  // one arm
  const drawArm = (i: number): void => {
    const sd = i === 0 ? -1 : 1;
    const nr = armNear(i);
    const sk = skinAt(0.25 + nr * 0.75);
    const f = 0.82 + 0.3 * nr;
    const sh = g.shJ[i];
    const el = g.elbow[i];
    const hd = g.hand[i];
    const hs = g.hs[i];
    const dx = hd[0] - el[0];
    const dy = hd[1] - el[1];
    const dl = Math.hypot(dx, dy) || 1;
    const wrist: V = [hd[0] - (dx / dl) * 4.2 * hs * 0.88, hd[1] - (dy / dl) * 4.2 * hs * 0.88];
    const dsh = 1 + 0.16 * p.turn * sd;
    tube(ctx, el, wrist, 7.4 * f, 4.8 * f * (0.8 + 0.2 * hs), 1.0 * f, sk);
    tube(ctx, sh, el, 10.2 * f * dsh, 7.4 * f, 1.6 * f, sk);
    ball(ctx, el[0], el[1], 5.6 * f, sk);
    ball(ctx, sh[0], sh[1] + 0.5, 9.2 * f * dsh, sk);
    drawHand(ctx, hd, el, hs, i === 0 ? p.gp0 : p.gp1, -sd, tint(COL.skinFar, COL.skinNear, 0.3 + nr * 0.7));
  };
  const first = armDepth[0] <= armDepth[1] ? 0 : 1;
  const second = 1 - first;
  if (g.hs[first] < 1.4) drawArm(first);

  // neck and head
  {
    const S = g.S;
    const pitD = cl(pit, 0, 1);
    const head: V = [g.head[0], g.head[1] + 6 * pitD];
    const R = g.headR * 0.92;
    const sk = skinAt(0.6);
    const neckTop: V = [head[0], head[1] + R * 0.5];
    tube(ctx, [S[0], S[1] + 1], neckTop, 13, 10 + 0.8 * lean, 0, skinAt(0.45));
    // traps rise as the head drops
    ctx.fillStyle = skinAt(0.5);
    ctx.beginPath();
    blob(ctx, [
      [S[0] - 24, S[1] + 2], [S[0] - 12, S[1] - 12 - 2 * pitD], [S[0] + 12, S[1] - 12 - 2 * pitD], [S[0] + 24, S[1] + 2], [S[0], S[1] + 6],
    ]);
    ctx.fill();
    drawHead(ctx, head, R, pit, p.look, sk, skinAt(0.3));
    // shadow under the chin
    ctx.fillStyle = 'rgba(30,12,6,0.2)';
    ctx.beginPath();
    ctx.ellipse(head[0], head[1] + R * 1.02, R * 0.6, R * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (g.hs[first] >= 1.4) drawArm(first);
  drawArm(second);
  ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: number, size: number, color: string): void {
  const s = size;
  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.moveTo(x + dir * s, y);
  ctx.lineTo(x + dir * s * 0.25, y - s * 0.7);
  ctx.lineTo(x + dir * s * 0.25, y - s * 0.28);
  ctx.lineTo(x - dir * s, y - s * 0.28);
  ctx.lineTo(x - dir * s, y + s * 0.28);
  ctx.lineTo(x + dir * s * 0.25, y + s * 0.28);
  ctx.lineTo(x + dir * s * 0.25, y + s * 0.7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const easeOut = (x: number): number => 1 - (1 - clamp(x, 0, 1)) ** 2;

/** Piecewise blend through keyframes [progress, pose, easing into it], eased between each pair. */
function frames(p: number, list: [number, Pose, ((x: number) => number)?][], fn: (x: number) => number = ease): Pose {
  if (p <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    if (p <= list[i][0]) {
      const [p0, a] = list[i - 1];
      const [p1, b, f] = list[i];
      return mix(a, b, (f ?? fn)((p - p0) / (p1 - p0)));
    }
  }
  return list[list.length - 1][1];
}

/** Canvas position and radius of a hand. */
function handScreen(g: Geo, p: Pose, i: number, u: number, cx: number, gy: number): { x: number; y: number; r: number } {
  const s = u * p.sc;
  return { x: cx + p.ox * u + g.hand[i][0] * s, y: gy + g.hand[i][1] * s, r: 9 * g.hs[i] * s };
}
// ---------------------------------------------------------------------------
// end of the shared figure code
// ---------------------------------------------------------------------------

type MoveKind = 'collar' | 'drag' | 'step' | 'fake';
type Mode = 'idle' | 'move' | 'shot' | 'finish' | 'stuffed' | 'behind';

interface Move {
  kind: MoveKind;
  side: number; // -1 left hand / left step, 1 right
  start: number;
  dur: number;
  shootAfter: boolean;
  fight: boolean;
  life: number; // hand fight: time to clear it
  ringShown: boolean;
}

interface Shot {
  start: number;
  dur: number;
  side: number; // -1 = player's left leg, 0 = double leg, 1 = right leg
  failed: boolean;
}

type CueType = 'shot' | 'fake' | 'fight' | 'behind';
interface Cue {
  type: CueType;
  onset: number;
  life: number;
  level: number;
  side: number; // shot: side the shot goes to; behind: arrow direction
  dirMatters: boolean;
}

const SWIPE_MIN = 28;
const diagOf = (dx: number, dy: number): number => (Math.abs(dx) > 0.45 * Math.abs(dy) ? (dx < 0 ? -1 : 1) : 0);

/** Below this level the shot is announced ("Sprawl!"); from it on the player has to read it. */
const CALL_BELOW_LEVEL = 4;
const tr = t;

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  let called = false;
  let cleanSprawls = 0;
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();

  const lead = rng() < 0.5 ? -1 : 1;
  const cx = w / 2;
  const G = h * 0.8;
  const u = Math.min((G - 105) / 190, w / 250);

  let mode: Mode = 'idle';
  let nextAt = -1;
  let nextIsShot = false;
  let setups = 0;
  let lastKind: MoveKind | null = null;
  let move: Move | null = null;
  let shot: Shot | null = null;
  let cue: Cue | null = null;
  let fast = false; // a collar tie landed: the next shot is 20% faster
  let pendingBehind = false;
  let finishT0 = 0;
  let stuffT0 = 0;
  let stuffEnd = 0;
  let blend: { from: Pose; t0: number; dur: number } | null = null;
  let down: { x: number; y: number; t: number; used: boolean } | null = null;
  let now = 0;
  let hits = 0;
  let falseTaps = 0;
  let pose = neutral(0, lead);
  let geoNow = geo(pose);

  const pushed = (n: Pose): Pose => ({
    ...n, hip: 0.55, lean: 0.85, sc: 1.02, ox: 0, shift: 0, tilt: 0, step: 0.2, wt: 0.3, elb: 0, gp0: 0.9, gp1: 0.9,
    hx0: -40, hy0: 40, hs0: 1.25, hx1: 40, hy1: 40, hs1: 1.25,
  });

  /** Where the shot ends: fully dropped, driving in, filling the lower screen. */
  const arrived = (n: Pose, side: number): Pose => {
    const single = side !== 0;
    return {
      ...n, hip: 0.42, lean: 1, sc: 1.55, ox: side * 6, oy: 0.13, shift: side * 4, tilt: side * 8,
      step: 1, lift: 0, wt: 0.8, elb: 0, gp0: 0.85, gp1: 0.85, bl: 1, look: 0, turn: 0,
      hx0: single ? side * 22 - 16 : -30, hy0: 64, hs0: 1.9,
      hx1: single ? side * 22 + 16 : 30, hy1: single ? 72 : 64, hs1: 1.9,
    };
  };

  function recordTrial(rt: number | null, correct: boolean, level: number): void {
    trials.push({ rtMs: rt, correct, level });
    stair.record(correct);
    if (correct) hits++;
  }

  const pause = (): number => randRange(rng, lerp(900, 500, stair.k), lerp(1500, 900, stair.k));

  function goIdle(t: number, delay: number): void {
    mode = 'idle';
    nextAt = t + delay;
  }

  function startBlend(t: number, dur: number): void {
    blend = { from: pose, t0: t, dur };
  }

  function falseTap(x: number, y: number, t: number): void {
    falseTaps++;
    fx.miss();
    effects.cross(x, y, t);
  }

  // ----- moves ------------------------------------------------------------
  function startMove(t: number): void {
    closeFake();
    const k = stair.k;
    const lv = stair.level;
    const opts: [MoveKind, number][] = [
      ['collar', 30],
      ['drag', 30],
      ['step', 25],
    ];
    if (lv >= 4) opts.push(['fake', 16]);
    const pool = opts.filter(([kind]) => kind !== lastKind);
    let r = rng() * pool.reduce((s, [, wgt]) => s + wgt, 0);
    let kind = pool[0][0];
    for (const [kd, wgt] of pool) {
      r -= wgt;
      if (r <= 0) {
        kind = kd;
        break;
      }
    }
    lastKind = kind;
    setups++;
    const prob = kind === 'step' ? 0.25 : kind === 'fake' ? 0.4 : 0.65;
    const shootAfter = setups >= 4 || rng() < prob;
    const fight = kind === 'collar' && lv >= 5 && rng() < 0.5;
    const life = Math.max(450, lerp(900, 480, k));
    let dur = lerp(700, 380, k);
    if (fight) dur = 140 + life + 300;
    move = { kind, side: rng() < 0.5 ? -1 : 1, start: t, dur, shootAfter, fight, life, ringShown: false };
    mode = 'move';
    if (kind === 'fake') {
      cue = { type: 'fake', onset: t, life: dur + 250, level: stair.level, side: 0, dirMatters: false };
    }
  }

  function endMove(t: number): void {
    const m = move!;
    move = null;
    nextIsShot = m.shootAfter;
    const quick = m.shootAfter && (m.kind === 'collar' || m.kind === 'drag');
    goIdle(t, quick ? randRange(rng, 180, 420) : lerp(500, 220, stair.k));
  }

  function movePose(t: number, n: Pose): Pose {
    const m = move!;
    const el = t - m.start;
    const p = clamp(el / m.dur, 0, 1);
    const s = m.side;
    const hi = s < 0 ? 0 : 1;
    const withHand = (base: Pose, x: number, y: number, sz: number, grip: number): Pose => {
      const o = { ...base };
      if (hi === 0) {
        o.hx0 = x;
        o.hy0 = y;
        o.hs0 = sz;
        o.gp0 = grip;
      } else {
        o.hx1 = x;
        o.hy1 = y;
        o.hs1 = sz;
        o.gp1 = grip;
      }
      return o;
    };
    if (m.kind === 'collar') {
      // the shoulder leads, the arm reaches up and forward to the player's neck, the hand opens, the torso leans in
      const peak = withHand(
        { ...n, lean: 0.42, sc: 1.08, tilt: s * 8, hip: 0.88, step: 0.9, turn: s * 0.8, look: 0, elb: 0.3 }, s * 12, -56, 2.1, 0,
      );
      if (m.fight) {
        const reach = 140 + m.life;
        if (el < reach) return mix(n, peak, ease(el / reach));
        const cup = withHand(peak, s * 12, -56, 2.1, 0.8);
        return frames((el - reach) / (m.dur - reach), [[0, peak], [0.45, peak], [0.6, cup], [1, n]]);
      }
      const load = { ...n, tilt: -s * 3, lean: 0.3, hip: 0.87, turn: -s * 0.3 };
      const cup = withHand(peak, s * 12, -52, 2.0, 0.75);
      return frames(p, [[0, n], [0.1, load], [0.38, peak, easeOut], [0.6, peak], [0.72, cup], [1, n]]);
    }
    if (m.kind === 'drag') {
      // hand reaches out at chest height, grabs the wrist, and snaps back across his body, the shoulder turning
      const load = { ...n, lean: 0.3, tilt: -s * 3, turn: -s * 0.3, hip: 0.88 };
      const reach = withHand({ ...n, lean: 0.34, sc: 1.05, turn: s * 0.5, look: s * 0.3, step: 0.7 }, s * 62, 6, 1.8, 0);
      const grab = withHand({ ...n, lean: 0.38, sc: 1.05, turn: s * 0.6, look: s * 0.3, step: 0.7 }, s * 62, 6, 1.5, 1);
      const pull = withHand(
        { ...n, lean: 0.5, sc: 0.97, tilt: s * 16, shift: s * 8, hip: 0.86, turn: -s * 0.9, look: -s * 0.2, bl: 0 }, s * 8, 60, 1.15, 1,
      );
      return frames(p, [[0, n], [0.12, load], [0.3, reach, easeOut], [0.45, grab], [0.75, pull, easeOut], [1, n]]);
    }
    if (m.kind === 'step') {
      // lead foot lifts and steps out first, the hips follow, the back foot slides after, then he recovers
      const base = { ...n, look: s * 0.4 };
      const k1 = { ...base, shift: -s * 6, tilt: -s * 3, lift: 0.35, hip: 0.87 };
      const k2 = { ...base, ox: s * 10, fx: s * 30, bx: -s * 8, lift: 1, tilt: s * 4, shift: s * 2, lean: 0.34, hip: 0.86 };
      const k3 = { ...base, ox: s * 18, fx: s * 24, bx: -s * 18, lift: 0, tilt: s * 8, shift: s * 8, lean: 0.38, hip: 0.85 };
      const k4 = { ...base, ox: s * 36, fx: s * 6, bx: 0, lift: 0, tilt: s * 10, shift: s * 4, lean: 0.38, hip: 0.86 };
      const out = frames(p, [[0, n], [0.18, k1], [0.42, k2], [0.62, k3], [0.82, k4], [1, { ...n, ox: s * 4 }]]);
      // the foot arcs through the air while it travels
      const arc = p < 0.18 ? ease(p / 0.18) * 0.35 : p < 0.62 ? Math.sin(Math.PI * clamp((p - 0.18) / 0.44, 0, 1)) * 0.95 + 0.05 : 0;
      out.lift = arc;
      return out;
    }
    // level-change fake: hips and head dip like a shot, then he stops and comes straight back up
    const dip: Pose = {
      ...n, hip: 0.76, lean: 0.6, sc: 1.04, hy0: 22, hy1: 24, hs0: 1.2, hs1: 1.2, look: 0, gp0: 0.55, gp1: 0.55, turn: s * 0.3,
    };
    const hold: Pose = { ...dip, tilt: s * 6, hip: 0.78, lean: 0.52, turn: s * 0.6 };
    const up: Pose = { ...n, hip: 0.99, lean: 0.18, sc: 0.99, hy0: -6, hy1: -4 };
    return frames(p, [[0, n], [0.3, dip, easeOut], [0.5, hold], [0.72, up], [1, n]]);
  }

  // ----- shots ------------------------------------------------------------
  function startShot(t: number): void {
    closeFake();
    const k = stair.k;
    const lv = stair.level;
    let dur = lerp(780, 340, k);
    if (fast) dur /= 1.2;
    fast = false;
    const dirMatters = lv >= 4;
    const side = dirMatters ? [-1, 0, 1][Math.floor(rng() * 3)] : 0;
    shot = { start: t, dur, side, failed: false };
    cue = { type: 'shot', onset: t, life: dur, level: lv, side, dirMatters };
    mode = 'shot';
    // While learning (below level 4) the shot is called out, in text and by voice.
    called = lv < CALL_BELOW_LEVEL;
    if (called) speak(tr('voice.sprawl'), true);
  }

  /** The shot: the same dip as the fake, then back knee drive, penetration step, head and chest low, arms to the legs. */
  const shotPose = (t: number, n: Pose): Pose => {
    const sh = shot!;
    const p = clamp((t - sh.start) / sh.dur, 0, 1);
    const a = arrived(n, sh.side);
    const dip: Pose = {
      ...n, hip: 0.78, lean: 0.58, sc: 1.04, hy0: 22, hy1: 24, hs0: 1.2, hs1: 1.2, look: 0, gp0: 0.55, gp1: 0.55,
    };
    const drive: Pose = {
      ...n, hip: 0.62, lean: 0.88, sc: 1.2, step: 1.8, bl: 0.6, wt: 0.5, ox: sh.side * 3, tilt: sh.side * 4, shift: sh.side * 3, look: 0,
      hx0: -28, hy0: 46, hs0: 1.55, hx1: 28, hy1: 48, hs1: 1.55, gp0: 0.3, gp1: 0.3,
    };
    const deep: Pose = {
      ...a, hip: 0.49, lean: 1, sc: 1.42, oy: 0.085, step: 1.5, bl: 0.9, hs0: 1.75, hs1: 1.75, wt: 0.7,
    };
    const lin = (x: number): number => x;
    return frames(p, [[0, n], [0.2, dip, (x) => ease(x)], [0.42, drive, lin], [0.72, deep, lin], [1, a, lin]]);
  };

  function toFinish(t: number): void {
    mode = 'finish';
    finishT0 = t;
    const c = chest();
    effects.cross(c.x, c.y, t, 26 * u);
    effects.ring(c.x, c.y, t, 40 * u, theme.stop);
  }

  function chest(): { x: number; y: number } {
    const s = u * pose.sc;
    return { x: cx + pose.ox * u + geoNow.S[0] * s, y: G + pose.oy * h + (geoNow.S[1] + 18) * s };
  }

  function closeFake(): void {
    if (cue && cue.type === 'fake') {
      recordTrial(null, true, cue.level);
      cue = null;
    }
  }

  function startStuffed(t: number): void {
    startBlend(t, 140);
    mode = 'stuffed';
    stuffT0 = t;
    stuffEnd = t + 650;
    const c = chest();
    effects.burst(c.x, c.y, t, 34 * u);
    shot = null;
  }

  // ----- judging ----------------------------------------------------------
  function resolveShot(dx: number, dy: number, rt: number, t: number, x: number, y: number): void {
    const c = cue!;
    const isDown = dy > 0 && dy >= 0.5 * Math.abs(dx);
    const ok = isDown && (!c.dirMatters || diagOf(dx, dy) === c.side);
    recordTrial(rt, ok, c.level);
    cue = null;
    if (ok) {
      fx.hit();
      if (++cleanSprawls % 3 === 0) cheer();
      if (c.level >= 6) pendingBehind = true;
      startStuffed(t);
      if (pendingBehind) mode = 'behind';
    } else {
      fx.miss();
      effects.cross(x, y, t);
      shot!.failed = true;
    }
  }

  function clearFight(t: number): void {
    const c = cue!;
    recordTrial(t - c.onset, true, c.level);
    cue = null;
    fx.hit();
    const hp = handScreen(geoNow, pose, move!.side < 0 ? 0 : 1, u, cx, G + pose.oy * h);
    effects.burst(hp.x, hp.y, t, hp.r);
    startBlend(t, 220);
    const m = move!;
    move = null;
    nextIsShot = m.shootAfter;
    goIdle(t, nextIsShot ? randRange(rng, 260, 480) : lerp(500, 220, stair.k));
  }

  function failFight(t: number): void {
    const c = cue!;
    recordTrial(null, false, c.level);
    cue = null;
    fx.miss();
    fast = true;
    const hp = handScreen(geoNow, pose, move!.side < 0 ? 0 : 1, u, cx, G + pose.oy * h);
    effects.ring(hp.x, hp.y, t, hp.r * 1.4, theme.stop);
    effects.cross(hp.x, hp.y, t, hp.r);
  }

  function endBehind(t: number, ok: boolean, rt: number | null): void {
    const c = cue!;
    recordTrial(rt, ok, c.level);
    cue = null;
    if (ok) {
      fx.hit();
      effects.burst(cx + c.side * w * 0.28, G - 70 * u, t, 30);
    } else fx.miss();
    startBlend(t, 160);
    stuffT0 = t;
    stuffEnd = t + 600;
    mode = 'stuffed';
  }

  function expire(t: number): void {
    const c = cue;
    if (!c) return;
    const end = c.onset + c.life;
    if (t < end) return;
    // A swipe that began before the deadline still counts: wait for the lift.
    if (down && !down.used && down.t >= c.onset + ANTICIPATION_MS && down.t < end && t - down.t < 900) return;
    if (c.type === 'shot') {
      recordTrial(null, false, c.level);
      cue = null;
      fx.miss();
      if (shot) shot.failed = true;
    } else if (c.type === 'fake') {
      recordTrial(null, true, c.level);
      cue = null;
    } else if (c.type === 'fight') {
      failFight(t);
    } else {
      endBehind(t, false, null);
    }
  }

  // ----- the game loop ----------------------------------------------------
  function update(t: number): void {
    now = t;
    if (nextAt < 0) nextAt = t + 800;
    if (pendingBehind && mode === 'behind' && !cue) {
      pendingBehind = false;
      const k = stair.k;
      cue = {
        type: 'behind', onset: t, life: lerp(900, 480, k), level: stair.level,
        side: rng() < 0.5 ? -1 : 1, dirMatters: true,
      };
    }
    expire(t);
    if (mode === 'idle') {
      if (t >= nextAt && !(cfg.maxTrials != null && trials.length >= cfg.maxTrials)) {
        if (nextIsShot) {
          nextIsShot = false;
          startShot(t);
        } else startMove(t);
      }
    } else if (mode === 'move') {
      const m = move!;
      if (m.fight && !m.ringShown && t - m.start >= 140 && !cue) {
        m.ringShown = true;
        cue = { type: 'fight', onset: t, life: m.life, level: stair.level, side: m.side, dirMatters: false };
      }
      if (t - m.start >= m.dur && !(cue && cue.type === 'fight')) endMove(t);
    } else if (mode === 'shot') {
      const s = shot!;
      if (s.failed && t >= s.start + s.dur) toFinish(t);
    } else if (mode === 'finish') {
      if (t - finishT0 >= 800) {
        shot = null;
        setups = 0;
        goIdle(t, pause());
      }
    } else if (mode === 'stuffed') {
      if (t >= stuffEnd) {
        shot = null;
        setups = 0;
        goIdle(t, Math.max(0, pause() - 500));
      }
    }

    // pose for this frame
    const n = neutral(t, lead);
    let raw = n;
    if (mode === 'move') raw = movePose(t, n);
    else if (mode === 'shot') raw = shotPose(t, n);
    else if (mode === 'finish') {
      const a = arrived(n, shot ? shot.side : 0);
      raw = mix(a, n, ease((t - finishT0 - 450) / 350));
    } else if (mode === 'stuffed') raw = mix(pushed(n), n, ease((t - stuffT0 - 150) / (stuffEnd - stuffT0 - 150)));
    else if (mode === 'behind') raw = pushed(n);
    if (blend) {
      const q = (t - blend.t0) / blend.dur;
      if (q >= 1) blend = null;
      else raw = mix(blend.from, raw, ease(q));
    }
    pose = raw;
    geoNow = geo(pose);
  }

  function handPos(): { x: number; y: number; r: number } | null {
    if (!move) return null;
    return handScreen(geoNow, pose, move.side < 0 ? 0 : 1, u, cx, G + pose.oy * h);
  }

  return {
    pointerDown(x, y, t) {
      down = { x, y, t, used: false };
      const c = cue;
      if (c && c.type === 'fight' && t - c.onset >= ANTICIPATION_MS) {
        const hp = handPos();
        if (hp && Math.hypot(x - hp.x, y - hp.y) <= hitRadius(hp.r)) {
          down.used = true;
          clearFight(t);
        }
      }
    },

    pointerUp(x, y, t) {
      const d = down;
      down = null;
      if (!d || d.used) return;
      const dx = x - d.x;
      const dy = y - d.y;
      const c = cue;
      const inside = c && d.t >= c.onset && d.t < c.onset + c.life;
      if (Math.hypot(dx, dy) < SWIPE_MIN) {
        // a tap that is not a hand clear: counts as a stray touch
        falseTap(x, y, t);
        return;
      }
      if (!c || !inside) {
        falseTap(x, y, t);
        return;
      }
      const rt = d.t - c.onset;
      if (rt < ANTICIPATION_MS) {
        falseTap(x, y, t);
        return;
      }
      if (c.type === 'shot') resolveShot(dx, dy, rt, t, x, y);
      else if (c.type === 'fake') {
        falseTaps++;
        recordTrial(rt, false, c.level);
        cue = null;
        fx.miss();
        effects.cross(x, y, t);
      } else if (c.type === 'behind') {
        const ok = dx * c.side > 0 && Math.abs(dx) >= 0.7 * Math.abs(dy);
        endBehind(t, ok, rt);
        if (!ok) effects.cross(x, y, t);
      } else falseTap(x, y, t); // a swipe while a hand fight is open
    },

    update(t) {
      update(t);
    },

    render(ctx) {
      drawFigure(ctx, geoNow, pose, u, cx, G + pose.oy * h);
      const c = cue;
      if (c && c.type === 'fight') {
        const hp = handPos();
        if (hp) {
          const rem = clamp(1 - (now - c.onset) / c.life, 0, 1);
          const rr = hitRadius(hp.r) * 0.8;
          ctx.save();
          ctx.strokeStyle = theme.go;
          ctx.lineWidth = 4;
          ctx.shadowColor = theme.go;
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(hp.x, hp.y, rr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.lineWidth = 3;
          ctx.globalAlpha = 0.7;
          ctx.beginPath();
          ctx.arc(hp.x, hp.y, rr + 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rem);
          ctx.stroke();
          ctx.restore();
        }
      } else if (c && c.type === 'behind') {
        drawArrow(ctx, cx + c.side * w * 0.26, G - 55 * u, c.side, Math.min(46, w * 0.12), theme.go);
      }
      if (called && mode === 'shot' && cue && cue.type === 'shot') {
        ctx.save();
        ctx.font = `800 ${Math.round(Math.min(34, w * 0.085))}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = theme.text;
        ctx.fillText(tr('voice.sprawl'), w / 2, 92);
        ctx.restore();
      }
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('sprawl', trials, falseTaps),
  };
}

export const sprawl: GameDef = {
  id: 'sprawl',
  nameKey: 'game.sprawl.name',
  tutorialKeys: ['game.sprawl.tut1', 'game.sprawl.tut2', 'game.sprawl.tut3'],
  create,
};
