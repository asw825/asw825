import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { state } from '../core/storage';
import { ANTICIPATION_MS, clamp, lerp, pick } from '../core/timing';
import { t } from '../i18n';
import { FONT, theme } from '../ui/theme';
import { cheer, speak } from '../ui/voice';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

/** When false the combination's name line is left out and only the in/out-fight tag shows. */
const SHOW_FIGHTER_NAMES = true;

/*
 * Codes: 1 jab, 2 cross, 3 lead hook, 4 rear hook, 5 lead uppercut, 6 rear uppercut, B = to the body,
 * DK duck, WV-L / WV-R weave (swipe toward the side the swing comes from), SL-L / SL-R slip (swipe that way),
 * SW sway, PR parry.
 */
type Tag = 'in' | 'out';
interface Recipe {
  /** i18n suffix of the fighter's name (box.f.<fighter>); absent for the unnamed basics. */
  fighter?: string;
  tag: Tag;
  seq: string[];
}

const NAMED: Recipe[] = [
  { fighter: 'tyson', tag: 'in', seq: ['SL-R', '4B', '6'] },
  { fighter: 'frazier', tag: 'in', seq: ['WV-L', 'WV-R', '3'] },
  { fighter: 'chavez', tag: 'in', seq: ['1', '3B', '3'] },
  { fighter: 'canelo', tag: 'in', seq: ['SL-L', '3B', '2'] },
  { fighter: 'ali', tag: 'out', seq: ['1', '1', '2'] },
  { fighter: 'mayweather', tag: 'out', seq: ['SW', '2'] },
  { fighter: 'leonard', tag: 'out', seq: ['1', '2', '3', '2'] },
  { fighter: 'inoue', tag: 'out', seq: ['1', '2', '3B'] },
];

const BASICS: Recipe[] = [
  { tag: 'out', seq: ['1'] },
  { tag: 'out', seq: ['2'] },
  { tag: 'out', seq: ['1', '2'] },
  { tag: 'out', seq: ['1', '1', '2'] },
  { tag: 'in', seq: ['1', '2', '3'] },
  { tag: 'in', seq: ['1', '2', 'DK'] },
  { tag: 'out', seq: ['1', '2', '3', '2'] },
  { tag: 'out', seq: ['PR', '2'] },
  { tag: 'out', seq: ['1', '2', 'SW', '2'] },
];

const PUNCHES = ['1', '2', '3', '4', '5', '6', '1B', '2B', '3B', '4B'];
const DEFENCES = ['DK', 'WV-L', 'WV-R', 'SL-L', 'SL-R', 'SW', 'PR'];
const FEINT_LIFE = 450;
const SWIPE_MIN = 28;

/** The word the coach calls for a code (voice.box.<word>); a feint is never called. */
function callKey(code: string): string | null {
  if (code.startsWith('F:')) return null;
  if (code === 'DK') return 'voice.box.duck';
  if (code.startsWith('WV')) return 'voice.box.weave';
  if (code.startsWith('SL')) return 'voice.box.slip';
  if (code === 'SW') return 'voice.box.sway';
  if (code === 'PR') return 'voice.box.parry';
  const n = code[0];
  if (code.endsWith('B')) return n === '3' || n === '4' ? 'voice.box.bodyHook' : 'voice.box.body';
  if (n === '1') return 'voice.box.one';
  if (n === '2') return 'voice.box.two';
  return n === '3' || n === '4' ? 'voice.box.hook' : 'voice.box.upper';
}

type Dir = 'up' | 'down' | 'left' | 'right';
type Kind = 'punch' | 'duck' | 'weave' | 'slip' | 'sway' | 'parry' | 'feint';

interface Combo {
  tag: Tag;
  nameKey: string | null;
  seq: string[];
  idx: number;
  marks: boolean[];
  over: boolean;
}

interface Cue {
  kind: Kind;
  punch: number;
  body: boolean;
  /** Which side the swing / mitt belongs to: -1 left, 1 right (logical, right-handed layout). */
  side: -1 | 1;
  x: number;
  y: number;
  r: number;
  onset: number;
  life: number;
  level: number;
  dir: Dir | null;
  hint: boolean;
  /** true when the answer is a tap (punch, parry) */
  tap: boolean;
}

interface Down {
  x: number;
  y: number;
  t: number;
  cue: Cue | null;
  done: boolean;
}

// ---- figure toolkit: a small 3D skeleton projected to tapered 2D shapes (copied into each game on purpose) ----

interface V {
  x: number;
  y: number;
}
interface V3 {
  x: number;
  y: number;
  z: number;
}
interface Mat {
  lt: string;
  base: string;
  dk: string;
}

/** Perspective distance in px: a point at depth z (towards the player) is drawn PD / (PD - z) times larger. */
const PD = 250;
const kOf = (z: number): number => PD / Math.max(70, PD - z);
const zOf = (k: number): number => PD * (1 - 1 / k);
/** Which side the light comes from (-1 = upper left); flipped when the canvas is mirrored for left-handed play. */
let LS = -1;
const OL = 'rgba(8,6,10,0.6)';

const vsub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const vadd = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const vmul = (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const vlen = (a: V3): number => Math.hypot(a.x, a.y, a.z);
const vdot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const vnorm = (a: V3): V3 => vmul(a, 1 / (vlen(a) || 1));

function hexRgb(c: string): number[] {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}
function mixc(a: string, b: string, t: number): string {
  const A = hexRgb(a);
  const B = hexRgb(b);
  const h = (i: number): string => Math.round(A[i] + (B[i] - A[i]) * t).toString(16).padStart(2, '0');
  return `#${h(0)}${h(1)}${h(2)}`;
}
const matOf = (base: string, up = 0.26, down = 0.4): Mat => ({ lt: mixc(base, '#ffffff', up), base, dk: mixc(base, '#000000', down) });

/** Top-left lit, bottom-right shaded fill over a square around (x, y). */
function shade(ctx: CanvasRenderingContext2D, x: number, y: number, rad: number, m: Mat): CanvasGradient {
  const g = ctx.createLinearGradient(x + LS * rad, y - rad, x - LS * rad, y + rad);
  g.addColorStop(0, m.lt);
  g.addColorStop(0.45, m.base);
  g.addColorStop(1, m.dk);
  return g;
}

/** Closed tapered capsule between two circles (ra at a, rb at b). */
function capsule(ctx: CanvasRenderingContext2D, a: V, ra: number, b: V, rb: number): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  if (L <= Math.abs(ra - rb) + 0.5) {
    const big = ra >= rb ? { p: a, r: ra } : { p: b, r: rb };
    ctx.moveTo(big.p.x + big.r, big.p.y);
    ctx.arc(big.p.x, big.p.y, big.r, 0, Math.PI * 2);
    return;
  }
  const ang = Math.atan2(dy, dx);
  const ph = Math.acos(clamp((ra - rb) / L, -1, 1));
  ctx.moveTo(a.x + Math.cos(ang + ph) * ra, a.y + Math.sin(ang + ph) * ra);
  ctx.arc(a.x, a.y, ra, ang + ph, ang - ph + Math.PI * 2);
  ctx.arc(b.x, b.y, rb, ang - ph, ang + ph);
  ctx.closePath();
}

function limb(ctx: CanvasRenderingContext2D, a: V, ra: number, b: V, rb: number, m: Mat): void {
  ctx.beginPath();
  capsule(ctx, a, ra, b, rb);
  ctx.fillStyle = shade(ctx, (a.x + b.x) / 2, (a.y + b.y) / 2, (ra + rb) * 0.55 + 1, m);
  ctx.fill();
  ctx.strokeStyle = OL;
  ctx.lineWidth = 1.3;
  ctx.stroke();
}

function ball(ctx: CanvasRenderingContext2D, p: V, r: number, m: Mat, outline = true): void {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = shade(ctx, p.x, p.y, r, m);
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = OL;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
}

/** Smooth path through points (quadratic midpoints). */
function curve(ctx: CanvasRenderingContext2D, pts: V[], move: boolean): void {
  if (move) ctx.moveTo(pts[0].x, pts[0].y);
  else ctx.lineTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const m = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
}

/** Two-bone IK in 3D: shoulder S to target T, elbow bent towards `pole`. */
function ik3(S: V3, T: V3, l1: number, l2: number, pole: V3): { E: V3; W: V3; over: number } {
  const d = vsub(T, S);
  const raw = vlen(d);
  const maxR = (l1 + l2) * 0.985;
  const minR = Math.abs(l1 - l2) + 6;
  const dist = clamp(raw, minR, maxR);
  const u = vnorm(d);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const hh = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  let pp = vsub(pole, vmul(u, vdot(pole, u)));
  if (vlen(pp) < 0.05) pp = vsub({ x: 0, y: 1, z: 0 }, vmul(u, u.y));
  pp = vnorm(pp);
  const E = vadd(vadd(S, vmul(u, a)), vmul(pp, hh));
  return { E, W: vadd(S, vmul(u, dist)), over: Math.max(0, raw - maxR) };
}

interface RigIn {
  cx: number;
  yC: number;
  H: number;
  a: number;
  yS: number;
  yW: number;
  yH: number;
  yHead: number;
  x0: number;
  tw: number;
  dip: [number, number];
  lean: V3;
  drop: number;
  headX: number;
  headY: number;
  roll: number;
  hipX: number;
}
interface Rig {
  p: RigIn;
  pr: (q: V3) => V & { k: number };
  sh3: V3[];
  sh: (V & { k: number })[];
  ch: (V & { k: number })[];
  wa: (V & { k: number })[];
  hp: (V & { k: number })[];
  neck: V & { k: number };
  head: V & { k: number };
  yaw: number;
}

function makeRig(p: RigIn): Rig {
  const pr = (q: V3): V & { k: number } => {
    const k = kOf(q.z);
    return { x: p.cx + (q.x - p.cx) * k, y: p.yC + (q.y - p.yC) * k, k };
  };
  const wt = [1, 0.8, 0.4, 0];
  const lv = (i: number): V3 => ({ x: p.lean.x * wt[i], y: (p.lean.y + p.drop) * wt[i], z: p.lean.z * wt[i] });
  const level = (i: number, half: number, y: number, tw: number, dip: [number, number], xs: number): V3[] =>
    [-1, 1].map((sg, j) => {
      const o = lv(i);
      return { x: p.x0 + xs + sg * half * Math.cos(tw) + o.x, y: y + dip[j] + o.y, z: sg * half * Math.sin(tw) + o.z };
    });
  const sh3 = level(0, p.a, p.yS, p.tw, p.dip, 0);
  const o0 = lv(0);
  const neck3: V3 = { x: p.x0 + o0.x, y: p.yS - 0.72 * p.H + o0.y + (p.dip[0] + p.dip[1]) * 0.25, z: o0.z };
  const head3: V3 = { x: p.x0 + p.headX + o0.x * 1.1, y: p.yHead + p.headY + o0.y * 1.1, z: o0.z * 1.1 + Math.sin(p.tw) * 0 };
  return {
    p,
    pr,
    sh3,
    sh: sh3.map(pr),
    ch: level(1, p.a * 0.8, p.yS + (p.yW - p.yS) * 0.38, p.tw * 0.85, [0, 0], 0).map(pr),
    wa: level(2, p.a * 0.6, p.yW, p.tw * 0.55, [0, 0], p.hipX * 0.5).map(pr),
    hp: level(3, p.a * 0.66, p.yH, p.tw * 0.3, [0, 0], p.hipX).map(pr),
    neck: pr(neck3),
    head: pr(head3),
    yaw: clamp(Math.sin(p.tw) * 0.9 + p.headX / (p.H * 1.2), -1, 1),
  };
}

/** Maps torso-local (u across -1..1, v down 0..1 from the shoulder line to the hips) to the screen. */
function torsoPt(r: Rig, u: number, v: number): V {
  const L = [r.sh[0], r.ch[0], r.wa[0], r.hp[0]];
  const R = [r.sh[1], r.ch[1], r.wa[1], r.hp[1]];
  const at = (E: V[]): V => {
    const f = clamp(v, 0, 1) * 3;
    const i = Math.min(2, Math.floor(f));
    const t = f - i;
    return { x: lerp(E[i].x, E[i + 1].x, t), y: lerp(E[i].y, E[i + 1].y, t) };
  };
  const l = at(L);
  const rr = at(R);
  const t = (u + 1) / 2;
  return { x: lerp(l.x, rr.x, t), y: lerp(l.y, rr.y, t) };
}

function torsoPath(ctx: CanvasRenderingContext2D, r: Rig): void {
  const H = r.p.H;
  const side = (i: number): V[] => {
    const sg = i === 0 ? -1 : 1;
    const sh = r.sh[i];
    const n = { x: r.neck.x + sg * 0.5 * H, y: r.neck.y + 0.05 * H };
    const top = { x: sh.x - sg * 0.3 * H, y: sh.y - 0.58 * H * sh.k };
    return [
      n,
      { x: lerp(n.x, top.x, 0.55), y: lerp(n.y, top.y, 0.62) + 0.04 * H },
      top,
      { x: sh.x - sg * 0.05 * H, y: sh.y + 0.45 * H * sh.k },
      r.ch[i],
      r.wa[i],
      r.hp[i],
    ];
  };
  const Lp = side(0);
  const Rp = side(1);
  ctx.beginPath();
  curve(ctx, Lp, true);
  ctx.lineTo(Rp[6].x, Rp[6].y);
  curve(ctx, Rp.slice().reverse(), false);
  ctx.closePath();
}

type Style = 'skin' | 'shirt';

function drawTorso(ctx: CanvasRenderingContext2D, r: Rig, m: Mat, style: Style): void {
  const H = r.p.H;
  const mid = torsoPt(r, 0, 0.4);
  torsoPath(ctx, r);
  ctx.fillStyle = shade(ctx, mid.x, mid.y, r.p.a * 1.1, m);
  ctx.fill();
  ctx.save();
  torsoPath(ctx, r);
  ctx.clip();
  // side shading: the torso turns away from the light
  const l = torsoPt(r, -1, 0.3);
  const rt = torsoPt(r, 1, 0.3);
  const g = ctx.createLinearGradient(l.x, 0, rt.x, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.22)');
  g.addColorStop(0.2, 'rgba(0,0,0,0)');
  g.addColorStop(0.72, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = g;
  ctx.fillRect(l.x - 20, r.sh[0].y - H, rt.x - l.x + 40, r.hp[0].y - r.sh[0].y + 2 * H);
  const u0 = -0.5 * Math.sin(r.p.tw);
  const T = (u: number, v: number): V => torsoPt(r, clamp(u + u0, -1, 1), v);
  ctx.lineCap = 'round';
  const line = (pts: [number, number][], col: string, wd: number): void => {
    ctx.strokeStyle = col;
    ctx.lineWidth = wd;
    ctx.beginPath();
    curve(ctx, pts.map(([u, v]) => T(u, v)), true);
    ctx.stroke();
  };
  if (style === 'skin') {
    // collarbones, pecs, sternum, abs, ribs
    for (const sg of [-1, 1]) {
      line([[sg * 0.1, 0.04], [sg * 0.45, 0.0], [sg * 0.8, 0.04]], 'rgba(0,0,0,0.22)', 0.07 * H);
      line([[sg * 0.1, 0.07], [sg * 0.45, 0.03], [sg * 0.8, 0.07]], 'rgba(255,255,255,0.16)', 0.05 * H);
      line([[sg * 0.06, 0.3], [sg * 0.38, 0.33], [sg * 0.82, 0.22]], 'rgba(0,0,0,0.34)', 0.1 * H);
      line([[sg * 0.06, 0.27], [sg * 0.38, 0.29], [sg * 0.8, 0.19]], 'rgba(255,255,255,0.14)', 0.06 * H);
      line([[sg * 0.9, 0.45], [sg * 0.62, 0.5], [sg * 0.42, 0.52]], 'rgba(0,0,0,0.2)', 0.06 * H);
      line([[sg * 0.86, 0.58], [sg * 0.6, 0.62], [sg * 0.4, 0.64]], 'rgba(0,0,0,0.18)', 0.06 * H);
      for (const v of [0.5, 0.64, 0.78]) line([[sg * 0.04, v], [sg * 0.2, v + 0.015], [sg * 0.36, v]], 'rgba(0,0,0,0.26)', 0.06 * H);
      line([[sg * 0.9, 0.8], [sg * 0.8, 0.95]], 'rgba(0,0,0,0.22)', 0.12 * H);
    }
    line([[0, 0.08], [0, 0.34]], 'rgba(0,0,0,0.18)', 0.05 * H);
    line([[0, 0.38], [0, 0.96]], 'rgba(0,0,0,0.26)', 0.05 * H);
    const nv = T(0, 0.88);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(nv.x, nv.y, 0.07 * H, 0.05 * H, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // shirt: collar, chest drape, folds, hem
    line([[-0.3, 0.0], [-0.18, 0.14], [0.18, 0.14], [0.3, 0.0]], 'rgba(0,0,0,0.45)', 0.1 * H);
    line([[-0.3, 0.025], [-0.18, 0.165], [0.18, 0.165], [0.3, 0.025]], 'rgba(255,255,255,0.14)', 0.05 * H);
    for (const sg of [-1, 1]) {
      line([[sg * 0.1, 0.38], [sg * 0.42, 0.4], [sg * 0.8, 0.32]], 'rgba(0,0,0,0.25)', 0.09 * H);
      line([[sg * 0.1, 0.35], [sg * 0.42, 0.37], [sg * 0.8, 0.29]], 'rgba(255,255,255,0.13)', 0.06 * H);
      line([[sg * 0.84, 0.55], [sg * 0.6, 0.66], [sg * 0.4, 0.8]], 'rgba(0,0,0,0.2)', 0.07 * H);
      line([[sg * 0.3, 0.6], [sg * 0.22, 0.8], [sg * 0.28, 0.98]], 'rgba(0,0,0,0.16)', 0.05 * H);
    }
    line([[-0.95, 0.99], [0, 1.02], [0.95, 0.99]], 'rgba(0,0,0,0.4)', 0.09 * H);
  }
  ctx.restore();
  torsoPath(ctx, r);
  ctx.strokeStyle = OL;
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

/** Trunks / pants and the thighs. yEnd: where the figure stops (it fades into the background there). */
function drawLower(ctx: CanvasRenderingContext2D, r: Rig, yEnd: number, skin: Mat, cloth: Mat, band: Mat, pants: boolean): void {
  const H = r.p.H;
  const hl = r.hp[0];
  const hr = r.hp[1];
  const yT = r.p.yH + (yEnd - r.p.yH) * 0.52;
  const cxm = (hl.x + hr.x) / 2;
  const wL = hl.x - 0.2 * H;
  const wR = hr.x + 0.2 * H;
  const y0 = r.p.yH - 0.1 * H;
  for (const [i, sg] of [[0, -1], [1, 1]] as [number, number][]) {
    const top = pants ? { x: cxm + sg * 0.78 * H, y: y0 + 0.6 * H } : { x: r.hp[i].x + sg * 0.05 * H, y: yT - 0.6 * H };
    const bot = pants ? { x: cxm + sg * 1.0 * H, y: yEnd + 1.5 * H } : { x: r.hp[i].x + sg * 0.5 * H, y: yEnd + 1.5 * H };
    limb(ctx, top, (pants ? 0.88 : 1.05) * H, bot, (pants ? 0.85 : 0.98) * H, pants ? cloth : skin);
    if (!pants) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.ellipse(top.x - sg * 0.3 * H, yT + 0.9 * H, 0.28 * H, 0.9 * H, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 0.08 * H;
      ctx.beginPath();
      ctx.moveTo(top.x + sg * 0.15 * H, y0 + 1.4 * H);
      ctx.lineTo(bot.x + sg * 0.15 * H, bot.y - 3 * H);
      ctx.stroke();
    }
  }
  // shorts / hips
  ctx.beginPath();
  ctx.moveTo(wL, y0);
  ctx.lineTo(wR, y0);
  if (pants) {
    ctx.lineTo(wR + 0.1 * H, y0 + 1.2 * H);
    ctx.lineTo(wL - 0.1 * H, y0 + 1.2 * H);
  } else {
    ctx.lineTo(wR + 0.45 * H, yT);
    ctx.lineTo(cxm + 0.08 * H, yT);
    ctx.lineTo(cxm, yT - 0.62 * H);
    ctx.lineTo(cxm - 0.08 * H, yT);
    ctx.lineTo(wL - 0.45 * H, yT);
  }
  ctx.closePath();
  ctx.fillStyle = shade(ctx, cxm, (y0 + yT) / 2, (wR - wL) * 0.6, cloth);
  ctx.fill();
  ctx.strokeStyle = OL;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // folds + side stripe
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 0.07 * H;
  ctx.beginPath();
  ctx.moveTo(cxm, y0 + 0.5 * H);
  ctx.lineTo(cxm, pants ? y0 + 1.2 * H : yT - 0.7 * H);
  ctx.stroke();
  if (!pants) {
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.moveTo(wL - 0.05 * H, y0 + 0.45 * H);
    ctx.lineTo(wL - 0.4 * H, yT);
    ctx.moveTo(wR + 0.05 * H, y0 + 0.45 * H);
    ctx.lineTo(wR + 0.4 * H, yT);
    ctx.stroke();
  }
  // waistband
  ctx.beginPath();
  ctx.moveTo(wL - 0.04 * H, y0 - 0.05 * H);
  ctx.lineTo(wR + 0.04 * H, y0 - 0.05 * H);
  ctx.lineTo(wR + 0.1 * H, y0 + 0.4 * H);
  ctx.lineTo(wL - 0.1 * H, y0 + 0.4 * H);
  ctx.closePath();
  ctx.fillStyle = shade(ctx, cxm, y0, (wR - wL) * 0.5, band);
  ctx.fill();
  ctx.strokeStyle = OL;
  ctx.stroke();
}

interface HeadIn {
  skin: Mat;
  hair: string;
  gear: Mat | null;
  stubble: number;
  mood: number;
}

/** A head seen from the front: ears, jaw, brow, eyes, nose, mouth, then hair or headgear. */
function drawHead(ctx: CanvasRenderingContext2D, r: Rig, o: HeadIn): void {
  const H = r.p.H;
  const hd = r.head;
  const yaw = r.yaw;
  ctx.save();
  ctx.translate(hd.x, hd.y);
  ctx.rotate(r.p.roll);
  ctx.scale(H * hd.k, H * hd.k);
  const lw = 1.3 / (H * hd.k);
  const skin = o.skin;
  // ears
  for (const sg of [-1, 1]) {
    const vis = 1 - 0.55 * Math.max(0, sg * -yaw);
    ctx.beginPath();
    ctx.ellipse(sg * 0.8, 0.02, 0.14 * vis, 0.27, 0, 0, Math.PI * 2);
    ctx.fillStyle = skin.dk;
    ctx.fill();
    ctx.strokeStyle = OL;
    ctx.lineWidth = lw;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(sg * 0.81, 0.04, 0.06 * vis, 0.14, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(0, 1.0, 0.55, 0.22, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fill();
  const head = (): void => {
    ctx.beginPath();
    ctx.moveTo(0, -1.02);
    ctx.bezierCurveTo(0.5, -1.02, 0.79, -0.7, 0.79, -0.3);
    ctx.bezierCurveTo(0.81, 0.1, 0.72, 0.4, 0.55, 0.64);
    ctx.bezierCurveTo(0.42, 0.86, 0.24, 1.02, 0, 1.03);
    ctx.bezierCurveTo(-0.24, 1.02, -0.42, 0.86, -0.55, 0.64);
    ctx.bezierCurveTo(-0.72, 0.4, -0.81, 0.1, -0.79, -0.3);
    ctx.bezierCurveTo(-0.79, -0.7, -0.5, -1.02, 0, -1.02);
    ctx.closePath();
  };
  head();
  const g = ctx.createLinearGradient(LS * 0.8, -0.8, -LS * 0.8, 0.9);
  g.addColorStop(0, skin.lt);
  g.addColorStop(0.5, skin.base);
  g.addColorStop(1, skin.dk);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  head();
  ctx.clip();
  // jaw / temple shading and the shadow under the brow
  const sh = ctx.createLinearGradient(-LS * 0.1, 0, -LS * 0.85, 0);
  sh.addColorStop(0, 'rgba(0,0,0,0)');
  sh.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = sh;
  ctx.fillRect(-1, -1.1, 2, 2.3);
  if (o.stubble > 0) {
    const st = ctx.createLinearGradient(0, 0.25, 0, 1.0);
    st.addColorStop(0, 'rgba(20,14,12,0)');
    st.addColorStop(0.35, `rgba(20,14,12,${0.5 * o.stubble})`);
    st.addColorStop(1, `rgba(20,14,12,${0.55 * o.stubble})`);
    ctx.fillStyle = st;
    ctx.beginPath();
    ctx.moveTo(-0.76, 0.1);
    ctx.quadraticCurveTo(-0.5, 0.42, 0, 0.5);
    ctx.quadraticCurveTo(0.5, 0.42, 0.76, 0.1);
    ctx.lineTo(0.9, 1.1);
    ctx.lineTo(-0.9, 1.1);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  head();
  ctx.strokeStyle = OL;
  ctx.lineWidth = lw * 1.2;
  ctx.stroke();
  // features, shifted a little when the head turns
  const fx = yaw * 0.16;
  ctx.save();
  ctx.translate(fx, 0);
  ctx.lineCap = 'round';
  for (const sg of [-1, 1]) {
    ctx.fillStyle = 'rgba(40,16,10,0.3)';
    ctx.beginPath();
    ctx.ellipse(sg * 0.33, -0.07, 0.24, 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#efe7df';
    ctx.beginPath();
    ctx.ellipse(sg * 0.33, -0.05, 0.12, 0.055, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#17110f';
    ctx.beginPath();
    ctx.arc(sg * 0.33 + yaw * 0.02, -0.05, 0.05, 0, Math.PI * 2);
    ctx.fill();
    // brow: lower on the inner end for a focused look
    ctx.strokeStyle = o.hair;
    ctx.lineWidth = 0.085;
    ctx.beginPath();
    ctx.moveTo(sg * 0.6, -0.25 - 0.03 * o.mood);
    ctx.lineTo(sg * 0.12, -0.17 + 0.04 * o.mood);
    ctx.stroke();
  }
  // nose
  ctx.strokeStyle = 'rgba(40,16,10,0.35)';
  ctx.lineWidth = 0.07;
  ctx.beginPath();
  ctx.moveTo(-LS * 0.07, -0.1);
  ctx.quadraticCurveTo(-LS * 0.12, 0.2, -LS * 0.13, 0.36);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.ellipse(LS * 0.03, 0.3, 0.07, 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(30,10,8,0.55)';
  ctx.beginPath();
  ctx.ellipse(-0.1, 0.42, 0.045, 0.03, 0, 0, Math.PI * 2);
  ctx.ellipse(0.1, 0.42, 0.045, 0.03, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,10,8,0.28)';
  ctx.lineWidth = 0.05;
  ctx.beginPath();
  ctx.moveTo(-0.14, 0.46);
  ctx.quadraticCurveTo(0, 0.52, 0.14, 0.46);
  ctx.stroke();
  // mouth, lower lip, chin
  ctx.strokeStyle = 'rgba(40,10,10,0.75)';
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.moveTo(-0.24, 0.67);
  ctx.quadraticCurveTo(0, 0.7 + 0.03 * o.mood, 0.24, 0.67);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath();
  ctx.ellipse(0, 0.78, 0.13, 0.04, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.beginPath();
  ctx.ellipse(0, 0.95, 0.2, 0.06, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // hair or headgear
  if (o.gear) {
    const gm = o.gear;
    const gg = ctx.createLinearGradient(LS * 0.8, -1, -LS * 0.8, 0.8);
    gg.addColorStop(0, gm.lt);
    gg.addColorStop(0.5, gm.base);
    gg.addColorStop(1, gm.dk);
    ctx.fillStyle = gg;
    ctx.strokeStyle = OL;
    ctx.lineWidth = lw * 1.2;
    // crown and brow band
    ctx.beginPath();
    ctx.moveTo(-0.86, -0.12);
    ctx.bezierCurveTo(-0.95, -0.8, -0.5, -1.2, 0, -1.2);
    ctx.bezierCurveTo(0.5, -1.2, 0.95, -0.8, 0.86, -0.12);
    ctx.lineTo(0.62, -0.3);
    ctx.quadraticCurveTo(0, -0.5, -0.62, -0.3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // cheek pads
    for (const sg of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sg * 0.88, -0.2);
      ctx.lineTo(sg * 0.6, -0.3);
      ctx.quadraticCurveTo(sg * 0.5, 0.2, sg * 0.5, 0.58);
      ctx.quadraticCurveTo(sg * 0.62, 0.84, sg * 0.78, 0.7);
      ctx.quadraticCurveTo(sg * 0.95, 0.4, sg * 0.88, -0.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(-0.6, -0.8);
    ctx.quadraticCurveTo(-0.2, -1.08, 0.3, -1.06);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.moveTo(0, -1.2);
    ctx.lineTo(0, -0.46);
    ctx.stroke();
    ctx.strokeStyle = gm.dk;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(-0.52, 0.66);
    ctx.quadraticCurveTo(0, 1.12, 0.52, 0.66);
    ctx.stroke();
  } else {
    ctx.fillStyle = o.hair;
    ctx.beginPath();
    ctx.moveTo(-0.8, -0.18);
    ctx.bezierCurveTo(-0.9, -0.75, -0.5, -1.12, 0, -1.12);
    ctx.bezierCurveTo(0.5, -1.12, 0.9, -0.75, 0.8, -0.18);
    ctx.lineTo(0.7, -0.38);
    ctx.bezierCurveTo(0.55, -0.62, 0.2, -0.66, 0, -0.62);
    ctx.bezierCurveTo(-0.2, -0.66, -0.55, -0.62, -0.7, -0.38);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.moveTo(-0.5, -0.88);
    ctx.quadraticCurveTo(-0.1, -1.04, 0.35, -0.98);
    ctx.stroke();
  }
  ctx.restore();
}

/** Neck and the muscles that join it to the shoulders. */
function drawNeck(ctx: CanvasRenderingContext2D, r: Rig, m: Mat): void {
  const H = r.p.H;
  const top = { x: r.head.x, y: r.head.y + 0.55 * H * r.head.k };
  limb(ctx, top, 0.5 * H, r.neck, 0.64 * H, m);
}

/** Rounded-square outline (n = 2 is an ellipse, higher is boxier). */
function squircle(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, n: number): void {
  ctx.beginPath();
  for (let i = 0; i <= 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const px = x + rx * Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
    const py = y + ry * Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

interface MittLook {
  face: Mat;
  rim: Mat;
  stroke: string | null;
  glow: number;
  dot: boolean;
  shadow: number;
}

/**
 * A focus mitt: padded rim, face with stitching and a target. (fx, fy) says where the face points:
 * (0, 0) straight at the player, (+-1, 0) edge-on with the face towards the middle (hook), (0, 1) face down (uppercut).
 */
function drawMitt(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fx: number, fy: number, ang: number, lk: MittLook): void {
  const r = Math.min(rx, ry) + Math.max(rx, ry);
  const u = r / 2;
  ctx.save();
  if (lk.shadow > 0.02) {
    const sx = x + 0.1 * rx;
    const sy = y + 0.32 * ry;
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(rx, ry) * 1.3);
    g.addColorStop(0, `rgba(0,0,0,${0.5 * lk.shadow})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - 1.6 * Math.max(rx, ry), sy - 1.6 * Math.max(rx, ry), 3.2 * Math.max(rx, ry), 3.2 * Math.max(rx, ry));
  }
  if (lk.glow > 0.01) {
    ctx.shadowColor = theme.go;
    ctx.shadowBlur = 14 * lk.glow;
  }
  // hand cuff and strap at the wrist side
  {
    const co = Math.cos(ang);
    const si = Math.sin(ang);
    const e = 1 / Math.sqrt((co * co) / (rx * rx) + (si * si) / (ry * ry));
    const cw = clamp(0.8 * Math.min(rx, ry), 12, 44);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang - Math.PI / 2);
    ctx.beginPath();
    ctx.roundRect(-cw / 2, e * 0.55, cw, e * 0.8, cw * 0.25);
    ctx.fillStyle = shade(ctx, 0, e, cw, lk.rim);
    ctx.fill();
    ctx.strokeStyle = OL;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(235,240,246,0.85)';
    ctx.fillRect(-cw / 2, e * 0.98, cw, e * 0.16);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.strokeRect(-cw / 2, e * 0.98, cw, e * 0.16);
    ctx.restore();
  }
  // padded body
  squircle(ctx, x, y, rx, ry, 2.6);
  ctx.fillStyle = shade(ctx, x, y, Math.max(rx, ry), lk.rim);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = lk.stroke ?? OL;
  ctx.lineWidth = lk.stroke ? 3 : 1.6;
  ctx.stroke();
  // face, pushed towards the side it looks at and narrower when seen edge-on
  const side = Math.abs(fx);
  const frx = rx * (1 - 0.5 * side) * 0.88;
  const fry = ry * (1 - 0.46 * fy) * 0.88;
  const fcx = x + fx * rx * 0.34;
  const fcy = y + fy * ry * 0.4;
  squircle(ctx, fcx, fcy, frx, fry, 2.6);
  ctx.fillStyle = shade(ctx, fcx, fcy, Math.max(frx, fry), lk.face);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = Math.max(1.2, u * 0.035);
  ctx.stroke();
  // stitching
  ctx.save();
  ctx.setLineDash([Math.max(3, u * 0.07), Math.max(3, u * 0.07)]);
  ctx.strokeStyle = 'rgba(0,0,0,0.38)';
  ctx.lineWidth = Math.max(1.3, u * 0.03);
  squircle(ctx, fcx, fcy, frx * 0.82, fry * 0.82, 2.6);
  ctx.stroke();
  ctx.restore();
  // target ring (and a dot while the mitt is idle)
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = Math.max(2, u * 0.07);
  ctx.beginPath();
  ctx.ellipse(fcx, fcy, frx * 0.46, fry * 0.46, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (lk.dot) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.ellipse(fcx, fcy, frx * 0.2, fry * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // gloss
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.beginPath();
  ctx.ellipse(fcx + LS * frx * 0.38, fcy - fry * 0.52, frx * 0.3, fry * 0.13, LS * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();
  const mir = state.hand === 'left';
  const X = (x: number): number => (mir ? w - x : x);

  const sc = Math.min(1, w / 360);
  const cx = w / 2;
  const top = 66;
  const bannerH = 54;
  const bannerY = h - bannerH - 6;
  const ph = bannerY - 10 - top;
  const headY = top + 0.2 * ph;

  // ---- the drawn coach (logic only needs the mitt positions below) -------------------------
  const fs = clamp(Math.min(w / 360, ph / 504), 0.8, 1.2);
  const H = 32 * fs;
  const yS0 = headY + 2.05 * H;
  const figBottom = bannerY - 6;
  const figSpan = figBottom - headY;
  const L1 = 3.0 * H;
  const L2 = 2.8 * H;
  const restR = 44 * sc;
  const skinM = matOf('#bb8259', 0.24, 0.45);
  const shirtM = matOf('#3a6c96', 0.3, 0.5);
  const pantsM = matOf('#2a3547', 0.25, 0.5);
  const tapeM = matOf('#dfe5ec', 0.1, 0.3);
  interface Mv {
    x: number;
    y: number;
    rx: number;
    ry: number;
    fx: number;
    fy: number;
    a: number;
    k: number;
    sty: 'lime' | 'swipe' | 'feint';
    ring: 'none' | 'lime' | 'feint';
    text: string;
    vx: number;
    vy: number;
    kick: number;
  }
  const restMv = (i: number): Mv => ({ x: cx + (i === 0 ? -1 : 1) * 0.24 * w, y: headY + 1.75 * H, rx: restR, ry: restR, fx: 0, fy: 0, a: 0, k: 1.2, sty: 'lime', ring: 'none', text: '', vx: 0, vy: 0, kick: 0 });
  const mv: Mv[] = [restMv(0), restMv(1)];
  const mixMat = (a: Mat, b: Mat, t: number): Mat => ({ lt: mixc(a.lt, b.lt, t), base: mixc(a.base, b.base, t), dk: mixc(a.dk, b.dk, t) });
  const NEUTRAL_FACE = matOf('#a3afc0', 0.25, 0.4);
  const NEUTRAL_RIM = matOf('#4f5d72', 0.3, 0.45);
  const STY: Record<'lime' | 'swipe' | 'feint', { face: Mat; rim: Mat; stroke: string | null }> = {
    lime: { face: matOf(theme.go, 0.3, 0.3), rim: matOf('#6f9a14', 0.25, 0.45), stroke: null },
    swipe: { face: matOf('#3f8bbd', 0.28, 0.4), rim: matOf('#1f4f76', 0.3, 0.45), stroke: theme.accent2 },
    feint: { face: matOf('#8f3a4b', 0.28, 0.4), rim: matOf('#4a1d29', 0.3, 0.45), stroke: theme.stop },
  };

  const vis = { t: 0, tw: 0, dip: [0, 0], lx: 0, lz: 0, cue: null as Cue | null };

  let combo: Combo | null = null;
  let cue: Cue | null = null;
  let down: Down | null = null;
  let nextAt = -1;
  let now = 0;
  let hits = 0;
  let falseTaps = 0;
  let lastKey = '';
  let cleanCombos = 0;

  // ---- combinations -------------------------------------------------------------------------

  const isShort = (c: string): boolean => /^[3-6]/.test(c) || c.endsWith('B') || c === 'DK' || c.startsWith('WV');

  function generate(): Recipe {
    const len = rng() < 0.5 ? 2 : 3;
    const seq: string[] = [pick(rng, ['1', '2', '3', '1', '2'])];
    while (seq.length < len) seq.push(pick(rng, PUNCHES));
    if (rng() < 0.4) seq[1 + Math.floor(rng() * (len - 1))] = pick(rng, DEFENCES);
    const shortN = seq.filter(isShort).length;
    return { tag: shortN * 2 >= seq.length ? 'in' : 'out', seq };
  }

  function chooseRecipe(): Recipe {
    const L = stair.level;
    for (let tries = 0; tries < 6; tries++) {
      let r: Recipe;
      if (L < 3) r = pick(rng, BASICS.slice(0, 3));
      else if (L < 6) r = rng() < 0.5 ? pick(rng, BASICS.filter((b) => b.seq.length >= 2 && b.seq.length <= 3)) : generate();
      else r = pick(rng, [...NAMED, ...BASICS.filter((b) => b.seq.length === 4)]);
      if (r.seq.join() !== lastKey) {
        lastKey = r.seq.join();
        return r;
      }
    }
    return BASICS[2];
  }

  function newCombo(): Combo {
    const r = chooseRecipe();
    const seq = r.seq.slice();
    // Feints: level 7+, at most one per combination, never first.
    const L = stair.level;
    if (L >= 7 && rng() < (L >= 9 ? 0.4 : 0.2)) {
      const at = 1 + Math.floor(rng() * seq.length);
      seq.splice(at, 0, 'F:' + pick(rng, ['1', '2', '3', '4', '1B', '2B']));
    }
    return { tag: r.tag, nameKey: r.fighter ? `box.f.${r.fighter}` : null, seq, idx: 0, marks: [], over: false };
  }

  // ---- cues ---------------------------------------------------------------------------------

  function punchPos(n: number, body: boolean): { x: number; y: number } {
    const s = n % 2 === 1 ? -1 : 1; // odd = lead (left), even = rear (right)
    if (body) {
      return n <= 2 ? { x: cx + s * 0.2 * w, y: top + 0.6 * ph } : { x: cx + s * 0.3 * w, y: top + 0.58 * ph };
    }
    if (n <= 2) return { x: cx + s * 0.23 * w, y: top + 0.2 * ph };
    if (n <= 4) return { x: cx + s * 0.31 * w, y: top + 0.4 * ph };
    return { x: cx + s * 0.22 * w, y: top + 0.76 * ph };
  }

  function makeCue(spec: string, t0: number): Cue {
    const k = stair.k;
    const r = lerp(52, 38, k) * sc;
    const base = {
      punch: 0, body: false, side: 1 as -1 | 1, x: cx, y: headY, r, onset: t0,
      life: lerp(1500, 520, k), level: stair.level, dir: null as Dir | null, hint: stair.level < 6, tap: false,
    };
    const feint = spec.startsWith('F:');
    const code = feint ? spec.slice(2) : spec;
    const m = /^([1-6])(B?)$/.exec(code);
    if (m) {
      const n = Number(m[1]);
      const body = m[2] === 'B';
      const p = punchPos(n, body);
      return { ...base, kind: feint ? 'feint' : 'punch', punch: n, body, x: p.x, y: p.y, tap: !feint, life: feint ? FEINT_LIFE : base.life };
    }
    const side: -1 | 1 = rng() < 0.5 ? -1 : 1;
    switch (code) {
      case 'DK':
        return { ...base, kind: 'duck', side, dir: 'down' };
      case 'WV-L':
        return { ...base, kind: 'weave', side: -1, dir: 'left' };
      case 'WV-R':
        return { ...base, kind: 'weave', side: 1, dir: 'right' };
      case 'SL-L':
        return { ...base, kind: 'slip', side: 1, dir: 'left' };
      case 'SL-R':
        return { ...base, kind: 'slip', side: -1, dir: 'right' };
      case 'SW':
        return { ...base, kind: 'sway', dir: 'up' };
      default: // PR
        return { ...base, kind: 'parry', side, x: cx + side * 0.17 * w, y: headY + 0.1 * ph, tap: true };
    }
  }

  function spawnCue(t0: number): void {
    if (!combo) return;
    cue = makeCue(combo.seq[combo.idx], t0);
  }

  function endCue(t0: number, rt: number | null, correct: boolean): void {
    const c = cue;
    if (!c || !combo) return;
    trials.push({ rtMs: rt, correct, level: c.level });
    stair.record(correct);
    if (correct) hits++;
    cue = null;
    combo.marks.push(correct);
    combo.idx++;
    const k = stair.k;
    if (!correct || combo.idx >= combo.seq.length) {
      combo.over = true;
      // A word of encouragement after every second clean combination.
      if (correct && combo.seq.length > 1 && ++cleanCombos % 2 === 0) cheer();
      nextAt = t0 + lerp(1100, 600, k);
    } else nextAt = t0 + lerp(260, 120, k);
  }

  const cueCentre = (c: Cue): { x: number; y: number } => {
    const p = clamp((now - c.onset) / c.life, 0, 1);
    const half = w / 2 + c.r;
    switch (c.kind) {
      case 'duck':
        return { x: lerp(cx + c.side * half, cx - c.side * half, p), y: headY + 0.02 * ph };
      case 'weave':
        return { x: lerp(cx + c.side * half, cx + c.side * 0.04 * w, 1 - (1 - p) * (1 - p)), y: headY + 0.02 * ph - 0.07 * ph * Math.sin(Math.PI * p) };
      case 'slip':
        return { x: cx + c.side * 0.2 * w, y: headY + 0.05 * ph };
      case 'sway':
        return { x: cx, y: headY + 0.04 * ph };
      default:
        return { x: c.x, y: c.y };
    }
  };

  const hitsMitt = (c: Cue, x: number, y: number): boolean => Math.hypot(x - c.x, y - c.y) <= hitRadius(c.r);

  // ---- input --------------------------------------------------------------------------------

  const wrongTap = (x: number, y: number, t0: number): void => {
    falseTaps++;
    fx.miss();
    effects.cross(X(x), y, t0);
  };

  return {
    pointerDown(px, y, t0) {
      const x = X(px);
      const c = cue;
      const d: Down = { x, y, t: t0, cue: c, done: false };
      down = d;
      if (!c) return;
      if (c.kind === 'feint') {
        if (hitsMitt(c, x, y)) {
          d.done = true;
          falseTaps++;
          fx.miss();
          effects.cross(X(c.x), c.y, t0, c.r * 0.6);
          endCue(t0, t0 - c.onset, false);
        }
        return;
      }
      if (!c.tap) return; // swipe cue: judged when the finger lifts
      d.done = true;
      if (hitsMitt(c, x, y)) {
        const rt = t0 - c.onset;
        if (rt >= ANTICIPATION_MS) {
          fx.hit();
          effects.burst(X(c.x), c.y, t0, c.r);
          endCue(t0, rt, true);
          return;
        }
      }
      wrongTap(x, y, t0);
    },

    pointerUp(px, y, t0) {
      const d = down;
      down = null;
      if (!d || d.done) return;
      const x = X(px);
      const dx = x - d.x;
      const dy = y - d.y;
      const c = d.cue;
      if (Math.hypot(dx, dy) < SWIPE_MIN) {
        wrongTap(d.x, d.y, t0);
        return;
      }
      if (!c || c !== cue || c.tap || c.kind === 'feint') return; // a swipe answers nothing here
      if (d.t < c.onset + ANTICIPATION_MS) {
        wrongTap(d.x, d.y, t0);
        return;
      }
      if (d.t >= c.onset + c.life) return;
      const dir: Dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
      const rt = d.t - c.onset;
      const p = cueCentre(c);
      if (dir === c.dir) {
        fx.hit();
        effects.burst(X(p.x), p.y, t0, c.r * 0.9);
        endCue(t0, rt, true);
      } else {
        fx.miss();
        effects.cross(X(p.x), p.y, t0, c.r * 0.5);
        endCue(t0, rt, false);
      }
    },

    update(t0) {
      now = t0;
      if (nextAt < 0) nextAt = t0 + 700;
      const c = cue;
      if (c && t0 - c.onset >= c.life) {
        const d = down;
        const holding = d && !d.done && d.cue === c && d.t < c.onset + c.life && t0 < c.onset + c.life + 700;
        if (!holding) {
          const p = cueCentre(c);
          if (c.kind === 'feint') endCue(t0, null, true);
          else {
            fx.miss();
            effects.ring(X(p.x), p.y, t0, c.r, theme.stop);
            endCue(t0, null, false);
          }
        }
      }
      if (!cue && t0 >= nextAt && (cfg.maxTrials == null || trials.length < cfg.maxTrials)) {
        if (!combo || combo.over) {
          // The coach calls the combination (spoken and shown in the banner), then holds the mitts up.
          combo = newCombo();
          speak(combo.seq.map(callKey).filter((k): k is string => k != null).map((k) => t(k)).join(', '), true);
          nextAt = t0 + lerp(750, 400, stair.k);
          return;
        }
        spawnCue(t0);
      }
    },

    render(ctx) {
      const labels: { x: number; y: number; text: string; size: number; color: string }[] = [];
      LS = mir ? 1 : -1;
      ctx.save();
      if (mir) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      drawBackdrop(ctx);
      drawCoach(ctx, labels);
      drawFade(ctx);
      if (cue) drawCue(ctx, cue);
      ctx.restore();
      for (const l of labels) {
        ctx.save();
        ctx.font = `800 ${Math.round(l.size)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = l.color;
        ctx.fillText(l.text, X(l.x), l.y + 1);
        ctx.restore();
      }
      effects.render(ctx, now);
      drawBanner(ctx);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('padWork', trials, falseTaps),
  };

  // ---- drawing ------------------------------------------------------------------------------

  function armIndex(c: Cue): number {
    if (c.kind === 'punch' || c.kind === 'feint' || c.kind === 'parry') return c.x < cx ? 0 : 1;
    return c.side < 0 ? 0 : 1;
  }

  /** Where mitt i wants to be: the cue's mitt for the active arm, the guard for the other. */
  function mittTarget(i: number): Mv {
    const c = cue;
    const rest = restMv(i);
    if (!c || armIndex(c) !== i) return rest;
    const age = now - c.onset;
    const p = clamp(age / c.life, 0, 1);
    const pop = 0.8 + 0.2 * clamp(age / 90, 0, 1);
    const r = c.r;
    const base: Mv = { ...rest, a: 1 };
    switch (c.kind) {
      case 'punch':
      case 'feint': {
        const n = c.punch;
        const s = n % 2 === 1 ? -1 : 1;
        const hook = n === 3 || n === 4;
        const upper = n === 5 || n === 6;
        const feint = c.kind === 'feint';
        return {
          ...base,
          x: c.x,
          y: c.y,
          rx: (hook ? 0.46 : upper ? 1.18 : 1) * r * pop,
          ry: (hook ? 1.08 : upper ? 0.5 : 1) * r * pop,
          fx: hook ? -s : 0,
          fy: upper ? 1 : 0,
          sty: feint ? 'feint' : 'lime',
          ring: feint ? 'feint' : 'lime',
          text: `${n}${c.body ? 'B' : ''}`,
          k: 1.3,
        };
      }
      case 'parry': {
        const g = lerp(0.55, 1, clamp(p * 1.6, 0, 1));
        return { ...base, x: c.x, y: c.y, rx: r * g, ry: r * g, sty: 'swipe', ring: 'lime', k: 1.3 };
      }
      case 'duck': {
        const pos = cueCentre(c);
        return { ...base, x: pos.x, y: pos.y, rx: r * 1.05, ry: r * 1.05, sty: 'swipe', k: 1.25 };
      }
      case 'weave': {
        const pos = cueCentre(c);
        return { ...base, x: pos.x, y: pos.y, rx: r * 0.5, ry: r * 1.1, fx: -c.side, sty: 'swipe', k: 1.25 };
      }
      case 'slip': {
        const g = lerp(0.45, 1.35, p * p);
        const pos = cueCentre(c);
        return { ...base, x: pos.x, y: pos.y, rx: r * g, ry: r * g, sty: 'swipe', k: clamp(0.8 + 0.8 * g, 0.9, 2.4) };
      }
      default: {
        const g = lerp(0.35, 1.75, p * p);
        const pos = cueCentre(c);
        return { ...base, x: pos.x, y: pos.y, rx: r * g, ry: r * g, sty: 'swipe', k: clamp(0.8 + 0.8 * g, 0.9, 2.4) };
      }
    }
  }

  function polesFor(i: number): V3 {
    const s = i === 0 ? -1 : 1;
    const c = cue;
    if (c && armIndex(c) === i) {
      const n = c.punch;
      if (c.kind === 'punch' || c.kind === 'feint') {
        if (n === 5 || n === 6) return { x: s * 0.6, y: 0.4, z: -0.8 };
        if (n === 3 || n === 4) return { x: s * 0.7, y: 1, z: 0 };
        return { x: s * 0.35, y: 1, z: 0.1 };
      }
      return { x: s * 0.8, y: 0.8, z: 0 };
    }
    return { x: s * 0.3, y: 1, z: 0.15 };
  }

  function unproj(p: { x: number; y: number }, k: number): V3 {
    return { x: cx + (p.x - cx) / k, y: yS0 + (p.y - yS0) / k, z: zOf(k) };
  }

  function solveArm(rig: Rig, i: number, m: Mv): { S: V & { k: number }; E: V & { k: number }; W: V & { k: number }; over: V3 } {
    const T = unproj(m, m.k);
    const S = rig.sh3[i];
    const dir = vnorm(vsub(T, S));
    const res = ik3(S, vsub(T, vmul(dir, 0.9 * H)), L1, L2, polesFor(i));
    return { S: rig.sh[i], E: rig.pr(res.E), W: rig.pr(res.W), over: vmul(dir, Math.max(0, res.over)) };
  }

  function drawCoach(ctx: CanvasRenderingContext2D, labels: { x: number; y: number; text: string; size: number; color: string }[]): void {
    const dt = clamp(now - vis.t, 0, 60);
    vis.t = now;
    const fol = (c: number, t: number, tau: number): number => c + (t - c) * (1 - Math.exp(-dt / tau));
    const c = cue;
    const ci = c ? armIndex(c) : -1;
    if (vis.cue && !c) mv[armIndex(vis.cue)].kick = 1;
    vis.cue = c;
    // ---- mitts: they glide from the guard to the cue and back ----
    for (let i = 0; i < 2; i++) {
      const t = mittTarget(i);
      const m = mv[i];
      // a slightly under-damped spring: the mitt snaps to the cue with a little overshoot, and drops back to the guard
      const wn = ci === i ? 36 : 22;
      const zt = ci === i ? 0.62 : 1;
      for (let left = dt; left > 0; left -= 8) {
        const h8 = Math.min(8, left) / 1000;
        m.vx += (wn * wn * (t.x - m.x) - 2 * zt * wn * m.vx) * h8;
        m.vy += (wn * wn * (t.y - m.y) - 2 * zt * wn * m.vy) * h8;
        m.x += m.vx * h8;
        m.y += m.vy * h8;
      }
      m.kick = fol(m.kick, 0, 90);
      m.rx = fol(m.rx, t.rx, 55);
      m.ry = fol(m.ry, t.ry, 55);
      m.fx = fol(m.fx, t.fx, 55);
      m.fy = fol(m.fy, t.fy, 55);
      m.k = fol(m.k, t.k, 60);
      m.a = fol(m.a, t.a, 45);
      if (ci === i) {
        m.sty = t.sty;
        m.ring = t.ring;
        m.text = t.text;
      } else if (m.a < 0.03) m.ring = 'none';
    }
    // ---- body: the presenting shoulder comes forward, the coach leans into a swing ----
    let tw = 0.06 * Math.sin(now / 1100);
    const dip = [0, 0];
    let lz = 0;
    let lx = 0.12 * H * Math.sin(now / 900);
    if (c && ci >= 0) {
      const s = ci === 0 ? -1 : 1;
      if (c.kind === 'punch' || c.kind === 'feint' || c.kind === 'parry') tw = s * 0.3;
      else tw = clamp((mv[ci].x - cx) / (0.5 * w), -1, 1) * 0.55;
      dip[ci] = clamp((mv[ci].y - yS0 - 1.2 * H) * 0.1, -0.35 * H, 0.5 * H);
      lz = 0.25 * H;
      lx += s * 0.1 * H;
    }
    vis.tw = fol(vis.tw, tw, 70);
    vis.dip[0] = fol(vis.dip[0], dip[0], 70);
    vis.dip[1] = fol(vis.dip[1], dip[1], 70);
    vis.lx = fol(vis.lx, lx, 80);
    vis.lz = fol(vis.lz, lz, 80);
    const rigIn: RigIn = {
      cx,
      yC: yS0,
      H,
      a: 2.35 * H,
      yS: yS0,
      yW: headY + 0.4 * figSpan,
      yH: headY + 0.5 * figSpan,
      yHead: headY,
      x0: cx,
      tw: vis.tw,
      dip: [vis.dip[0], vis.dip[1]],
      lean: { x: vis.lx, y: 0, z: vis.lz },
      drop: 0.06 * H * Math.sin(now / 380),
      headX: 0,
      headY: 0,
      roll: -vis.tw * 0.12,
      hipX: -vis.lx * 0.5,
    };
    let rig = makeRig(rigIn);
    let pull: V3 = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 2; i++) pull = vadd(pull, solveArm(rig, i, mv[i]).over);
    const pl = vlen(pull);
    if (pl > 2.6 * H) pull = vmul(pull, (2.6 * H) / pl);
    rigIn.lean = vadd(rigIn.lean, pull);
    rig = makeRig(rigIn);
    ctx.save();
    ctx.lineJoin = 'round';
    drawLower(ctx, rig, figBottom, skinM, pantsM, matOf('#33415a', 0.2, 0.4), true);
    drawTorso(ctx, rig, shirtM, 'shirt');
    drawNeck(ctx, rig, skinM);
    drawHead(ctx, rig, { skin: skinM, hair: '#1a1411', gear: null, stubble: 0.7, mood: 0 });
    const order = [0, 1].sort((p, q) => mv[p].k - mv[q].k);
    for (const i of order) {
      const m = mv[i];
      const g = solveArm(rig, i, m);
      const kS = g.S.k;
      const ek = g.E.k;
      const wk = g.W.k;
      ball(ctx, g.S, 0.5 * H * kS, skinM);
      limb(ctx, g.S, 0.46 * H * kS, g.E, 0.34 * H * ek, skinM);
      ball(ctx, g.E, 0.34 * H * ek, skinM, false);
      limb(ctx, g.E, 0.37 * H * ek, g.W, 0.27 * H * wk, skinM);
      // sleeve
      const sl = { x: lerp(g.S.x, g.E.x, 0.58), y: lerp(g.S.y, g.E.y, 0.58) };
      ball(ctx, g.S, 0.62 * H * kS, shirtM);
      limb(ctx, g.S, 0.6 * H * kS, sl, 0.5 * H * lerp(kS, ek, 0.58), shirtM);
      // wrist tape holding the mitt
      const tp = { x: lerp(g.E.x, g.W.x, 0.7), y: lerp(g.E.y, g.W.y, 0.7) };
      limb(ctx, tp, 0.3 * H * lerp(ek, wk, 0.7), g.W, 0.31 * H * wk, tapeM);
      // streak behind a swinging mitt
      if (c && ci === i && (c.kind === 'duck' || c.kind === 'weave')) {
        ctx.save();
        ctx.strokeStyle = 'rgba(77,184,255,0.3)';
        ctx.lineWidth = c.r * (c.kind === 'duck' ? 0.7 : 0.5);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(m.x + c.side * c.r * 2.2, m.y - (c.kind === 'weave' ? 0.02 * ph : 0));
        ctx.lineTo(m.x + c.side * c.r * 0.4, m.y);
        ctx.stroke();
        ctx.restore();
      }
      const sty = STY[m.sty];
      const face = mixMat(NEUTRAL_FACE, sty.face, m.a);
      const rim = mixMat(NEUTRAL_RIM, sty.rim, m.a);
      drawMitt(ctx, m.x, m.y + 6 * m.kick, m.rx * (1 - 0.14 * m.kick), m.ry * (1 - 0.14 * m.kick), m.fx, m.fy, Math.hypot(g.W.x - m.x, g.W.y - m.y) < 4 ? Math.PI / 2 : Math.atan2(g.W.y - m.y, g.W.x - m.x), {
        face,
        rim,
        stroke: m.a > 0.5 ? sty.stroke : null,
        glow: m.sty === 'lime' ? clamp((m.a - 0.3) / 0.7, 0, 1) : 0,
        dot: m.a < 0.6,
        shadow: 0.6,
      });
      if (m.text && m.a > 0.4) {
        const hook = Math.abs(m.fx) > 0.5;
        const upper = m.fy > 0.5;
        const r0 = Math.max(m.rx, m.ry);
        labels.push({
          x: m.x + m.fx * m.rx * 0.34,
          y: m.y + m.fy * m.ry * 0.4,
          text: m.text,
          size: (hook ? 0.5 : upper ? 0.56 : 0.78) * (hook ? r0 / 1.08 : upper ? r0 / 1.18 : r0),
          color: m.sty === 'feint' ? theme.text : theme.bg,
        });
      }
    }
    ctx.restore();
  }

  function drawBackdrop(ctx: CanvasRenderingContext2D): void {
    const g = ctx.createRadialGradient(cx, headY + 2.6 * H, 0, cx, headY + 2.6 * H, 0.95 * w);
    g.addColorStop(0, 'rgba(60,84,116,0.5)');
    g.addColorStop(0.6, 'rgba(30,44,64,0.26)');
    g.addColorStop(1, 'rgba(11,15,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, top, w, figBottom - top);
  }

  function drawFade(ctx: CanvasRenderingContext2D): void {
    const g = ctx.createLinearGradient(0, figBottom - 80, 0, figBottom);
    g.addColorStop(0, 'rgba(11,15,20,0)');
    g.addColorStop(1, 'rgba(11,15,20,0.97)');
    ctx.fillStyle = g;
    ctx.fillRect(0, figBottom - 80, w, 80);
  }

  function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: Dir, len: number): void {
    const dx = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
    const dy = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
    const x1 = x + (dx * len) / 2;
    const y1 = y + (dy * len) / 2;
    const x0 = x - (dx * len) / 2;
    const y0 = y - (dy * len) / 2;
    const hd = 20 * sc;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass === 0 ? theme.bg : theme.accent2;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = pass === 0 ? 13 : 7;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1 - dx * hd * 0.5, y1 - dy * hd * 0.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - dx * hd + dy * hd * 0.8, y1 - dy * hd + dx * hd * 0.8);
      ctx.lineTo(x1 - dx * hd - dy * hd * 0.8, y1 - dy * hd - dx * hd * 0.8);
      ctx.closePath();
      ctx.lineWidth = pass === 0 ? 6 : 1;
      ctx.stroke();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string, dashed: boolean): void {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    if (dashed) ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.ellipse(x, y, rx + 9, ry + 9, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** Rings and direction hints on top of the mitt the coach is holding. */
  function drawCue(ctx: CanvasRenderingContext2D, c: Cue): void {
    const m = mv[armIndex(c)];
    ctx.save();
    switch (c.kind) {
      case 'punch':
      case 'feint':
      case 'parry':
        ctx.globalAlpha = clamp(m.a * 1.3, 0, 1);
        drawRing(ctx, m.x, m.y, m.rx, m.ry, c.kind === 'feint' ? theme.stop : theme.go, c.kind === 'feint');
        break;
      case 'duck':
        if (c.hint) arrow(ctx, cx, top + 0.56 * ph, 'down', 74 * sc);
        break;
      case 'weave':
        if (c.hint) arrow(ctx, cx, top + 0.56 * ph, c.dir!, 90 * sc);
        break;
      case 'slip':
        if (c.hint) arrow(ctx, cx, top + 0.62 * ph, c.dir!, 90 * sc);
        break;
      case 'sway':
        if (c.hint) arrow(ctx, cx, top + 0.7 * ph, 'up', 74 * sc);
        break;
    }
    ctx.restore();
  }

  function fit(ctx: CanvasRenderingContext2D, text: string, size: number, weight: number, maxW: number): number {
    let s = size;
    ctx.font = `${weight} ${s}px ${FONT}`;
    while (ctx.measureText(text).width > maxW && s > 9) {
      s -= 0.5;
      ctx.font = `${weight} ${s}px ${FONT}`;
    }
    return s;
  }

  function drawBanner(ctx: CanvasRenderingContext2D): void {
    if (!combo) return;
    ctx.save();
    const avail = w - 24;
    ctx.fillStyle = 'rgba(20,27,36,0.92)';
    ctx.beginPath();
    ctx.roundRect(8, bannerY, w - 16, bannerH, 12);
    ctx.fill();
    ctx.textBaseline = 'middle';
    const row1 = bannerY + 19;
    const tag = t(combo.tag === 'in' ? 'box.pad.in' : 'box.pad.out');
    const name = SHOW_FIGHTER_NAMES && combo.nameKey ? t('box.pad.style', { name: t(combo.nameKey) }) : '';
    ctx.font = `800 11px ${FONT}`;
    const pillW = ctx.measureText(tag).width + 18;
    let nameSize = 13;
    let nameW = 0;
    if (name) {
      nameSize = fit(ctx, name, 13, 600, avail - pillW - 10);
      nameW = ctx.measureText(name).width;
    }
    const total = pillW + (name ? 10 + nameW : 0);
    const x0 = (w - total) / 2;
    ctx.fillStyle = combo.tag === 'in' ? theme.warn : theme.accent2;
    ctx.beginPath();
    ctx.roundRect(x0, row1 - 10, pillW, 20, 10);
    ctx.fill();
    ctx.fillStyle = theme.bg;
    ctx.font = `800 11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(tag, x0 + pillW / 2, row1 + 1);
    if (name) {
      ctx.font = `600 ${nameSize}px ${FONT}`;
      ctx.fillStyle = theme.text;
      ctx.textAlign = 'left';
      ctx.fillText(name, x0 + pillW + 10, row1 + 1);
    }
    // The call, word by word: done (lime), failed (red), current (bright, underlined), still to come (dim).
    const words = combo.seq.map((code, i) => ({ i, key: callKey(code) })).filter((x): x is { i: number; key: string } => x.key != null);
    const sep = '  ·  ';
    const line = words.map((x) => t(x.key)).join(sep);
    const size = fit(ctx, line, 15, 800, avail);
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = 'left';
    const rowY = bannerY + 40;
    let x = (w - ctx.measureText(line).width) / 2;
    words.forEach((wd, j) => {
      const text = t(wd.key);
      const tw = ctx.measureText(text).width;
      const current = wd.i === combo!.idx && !combo!.over;
      ctx.fillStyle = wd.i < combo!.marks.length ? (combo!.marks[wd.i] ? theme.go : theme.stop) : current ? theme.text : theme.dim;
      ctx.fillText(text, x, rowY);
      if (current) ctx.fillRect(x, rowY + size * 0.62, tw, 2);
      x += tw;
      if (j < words.length - 1) {
        ctx.fillStyle = theme.dim;
        ctx.fillText(sep, x, rowY);
        x += ctx.measureText(sep).width;
      }
    });
    ctx.restore();
  }
}

export const padWork: GameDef = {
  id: 'padWork',
  nameKey: 'game.padWork.name',
  tutorialKeys: ['game.padWork.tut1', 'game.padWork.tut2', 'game.padWork.tut3'],
  create,
};
