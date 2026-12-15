import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { state } from '../core/storage';
import { ANTICIPATION_MS, clamp, lerp, randRange } from '../core/timing';
import { t } from '../i18n';
import { FONT, theme } from '../ui/theme';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

type Dir = 'up' | 'down' | 'left' | 'right';
type Kind = 'straight' | 'hook' | 'upper' | 'body';
type Side = -1 | 1;

interface Attack {
  kind: Kind;
  feint: boolean;
  /** Screen side of the punching glove (logical, right-handed layout). */
  side: Side;
  tellAt: number;
  tell: number;
  launchAt: number;
  travel: number;
  level: number;
  hint: number;
  /** A second punch follows after a correct defence (level 9+). */
  dbl: boolean;
}

interface Counter {
  x: number;
  y: number;
  r: number;
  onset: number;
  life: number;
  level: number;
}

interface Down {
  x: number;
  y: number;
  t: number;
  atk: Attack | null;
  done: boolean;
}

const FEINT_WINDOW = 500;
const SWIPE_MIN = 28;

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
const easeOutCubic = (p: number): number => 1 - Math.pow(1 - p, 3);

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

/** A boxing glove seen from the front. ang: direction the fingers point (from wrist to glove); thumb: local side of the thumb. */
function drawGlove(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, ang: number, thumb: number, gm: Mat, cm: Mat, shadow: number): void {
  ctx.save();
  if (shadow > 0.03) {
    const sx = x + 0.2 * r;
    const sy = y + 0.55 * r;
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 1.35);
    g.addColorStop(0, `rgba(0,0,0,${0.55 * shadow})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx - 1.5 * r, sy - 1.5 * r, 3 * r, 3 * r);
  }
  ctx.translate(x, y);
  const rot = ang + Math.PI / 2;
  ctx.rotate(rot);
  const lc = Math.cos(rot);
  const ls = Math.sin(rot);
  const lx = LS * 0.6;
  const ly = -0.8;
  const lloc = { x: lx * lc + ly * ls, y: -lx * ls + ly * lc };
  const lit = (m: Mat, rad: number, ox = 0, oy = 0): CanvasGradient => {
    const g = ctx.createLinearGradient(ox + lloc.x * rad, oy + lloc.y * rad, ox - lloc.x * rad, oy - lloc.y * rad);
    g.addColorStop(0, m.lt);
    g.addColorStop(0.5, m.base);
    g.addColorStop(1, m.dk);
    return g;
  };
  ctx.lineJoin = 'round';
  ctx.strokeStyle = OL;
  ctx.lineWidth = Math.max(1.4, r * 0.05);
  // wrist cuff with a velcro strap
  ctx.beginPath();
  ctx.roundRect(-0.62 * r, 0.42 * r, 1.24 * r, 1.05 * r, 0.2 * r);
  ctx.fillStyle = lit(cm, 0.9 * r, 0, 0.9 * r);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(-0.62 * r, 0.62 * r, 1.24 * r, 0.1 * r);
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(-0.62 * r, 1.05 * r, 1.24 * r, 0.09 * r);
  // fist mass
  ctx.beginPath();
  ctx.moveTo(-0.64 * r, 0.7 * r);
  ctx.bezierCurveTo(-1.0 * r, 0.32 * r, -1.06 * r, -0.55 * r, -0.55 * r, -0.92 * r);
  ctx.bezierCurveTo(-0.2 * r, -1.14 * r, 0.45 * r, -1.14 * r, 0.78 * r, -0.74 * r);
  ctx.bezierCurveTo(1.08 * r, -0.3 * r, 1.04 * r, 0.4 * r, 0.64 * r, 0.7 * r);
  ctx.closePath();
  ctx.fillStyle = lit(gm, 1.1 * r);
  ctx.fill();
  ctx.stroke();
  ctx.save();
  ctx.clip();
  // underside shade
  const ug = ctx.createRadialGradient(lloc.x * -0.2 * r, lloc.y * -0.2 * r, 0.3 * r, 0, 0, 1.25 * r);
  ug.addColorStop(0, 'rgba(0,0,0,0)');
  ug.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = ug;
  ctx.fillRect(-1.3 * r, -1.3 * r, 2.6 * r, 2.6 * r);
  // finger roll seam and knuckle highlight
  ctx.strokeStyle = 'rgba(0,0,0,0.38)';
  ctx.lineWidth = Math.max(1.3, r * 0.07);
  ctx.beginPath();
  ctx.moveTo(-1.0 * r, -0.02 * r);
  ctx.quadraticCurveTo(0, 0.3 * r, 1.0 * r, -0.02 * r);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = Math.max(1, r * 0.05);
  ctx.beginPath();
  ctx.moveTo(-1.0 * r, -0.1 * r);
  ctx.quadraticCurveTo(0, 0.2 * r, 1.0 * r, -0.1 * r);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.26)';
  ctx.beginPath();
  ctx.ellipse(lloc.x * 0.5 * r, -0.55 * r + lloc.y * 0.2 * r, 0.42 * r, 0.26 * r, lloc.x * 0.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // thumb
  ctx.save();
  ctx.translate(thumb * 0.8 * r, 0.22 * r);
  ctx.rotate(-thumb * 0.28);
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.3 * r, 0.52 * r, 0, 0, Math.PI * 2);
  ctx.fillStyle = lit(gm, 0.5 * r);
  ctx.fill();
  ctx.strokeStyle = OL;
  ctx.lineWidth = Math.max(1.3, r * 0.05);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.moveTo(-thumb * 0.15 * r, -0.2 * r);
  ctx.lineTo(-thumb * 0.15 * r, 0.3 * r);
  ctx.stroke();
  ctx.restore();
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
  const ph = h - 12 - top;
  const hr = 38 * sc;
  const headY = top + 0.2 * ph;
  const guardR = 28 * sc;
  const guardX = (s: Side): number => cx + s * 0.15 * w;
  const guardY = headY + hr * 0.9;

  // ---- the drawn body (logic only needs the head / guard / impact positions above) ----------
  const fs = clamp(Math.min(w / 360, ph / 562), 0.8, 1.2);
  const H = 38 * fs;
  const yS0 = headY + 2.05 * H;
  const figBottom = top + ph;
  const figSpan = figBottom - headY;
  const L1 = 2.9 * H;
  const L2 = 2.55 * H;
  const gloveBase = guardR / 1.25;
  const skinM = matOf('#cf9b74', 0.24, 0.42);
  const trunkM = matOf('#25406e', 0.3, 0.5);
  const bandM = matOf('#e9eef5', 0.1, 0.3);
  const gearM = matOf('#2b3d58', 0.3, 0.45);
  const gloveM = matOf('#2f70b4', 0.3, 0.45);
  const cuffM = matOf('#e6ecf3', 0.1, 0.3);
  const guardP = (s: Side): { x: number; y: number; r: number } => ({ x: guardX(s), y: guardY, r: guardR });
  const vis = {
    t: 0,
    tw: -0.15,
    dip: [0, 0],
    drop: 0,
    hx: 0,
    hy: 0,
    roll: 0,
    lx: 0,
    lz: 0,
    w: [0, 0],
    g: [guardP(-1), guardP(1)],
    last: null as Attack | null,
  };

  let atk: Attack | null = null;
  let counter: Counter | null = null;
  let counterAt = -1;
  let pendingDouble = false;
  let down: Down | null = null;
  let nextAt = -1;
  let now = 0;
  let hits = 0;
  let falseTaps = 0;
  let lastFeint = false;
  const marks: { x: number; y: number; r: number; t0: number }[] = [];

  // ---- geometry -----------------------------------------------------------------------------

  interface P {
    x: number;
    y: number;
    r: number;
  }
  const easeOut = (p: number): number => 1 - (1 - p) * (1 - p);

  /** Glove while the tell plays: tp 0 = guard, 1 = fully loaded. */
  function tellGlove(a: Attack, tp: number): P {
    const s = a.side;
    const e = easeOut(tp);
    const g: P = { x: guardX(s), y: guardY, r: guardR };
    let end: P;
    switch (a.kind) {
      case 'straight':
        end = { x: g.x + s * 0.05 * w, y: g.y + 0.05 * ph, r: guardR * 0.9 };
        break;
      case 'hook':
        end = { x: g.x + s * 0.2 * w, y: g.y + 0.07 * ph, r: guardR };
        break;
      case 'body':
        end = { x: g.x + s * 0.04 * w, y: g.y + 0.1 * ph, r: guardR * 0.9 };
        break;
      default:
        end = { x: cx + s * 0.14 * w, y: top + 0.7 * ph, r: guardR * 0.85 };
    }
    return { x: lerp(g.x, end.x, e), y: lerp(g.y, end.y, e), r: lerp(g.r, end.r, e) };
  }

  function impact(a: Attack): P {
    const s = a.side;
    switch (a.kind) {
      case 'straight':
        return { x: cx + s * 0.13 * w, y: top + 0.44 * ph, r: 86 * sc };
      case 'hook':
        return { x: cx + s * 0.04 * w, y: top + 0.4 * ph, r: 90 * sc };
      case 'upper':
        return { x: cx + s * 0.06 * w, y: top + 0.4 * ph, r: 86 * sc };
      default:
        return { x: cx + s * 0.1 * w, y: top + 0.6 * ph, r: 68 * sc };
    }
  }

  function flyGlove(a: Attack, p: number): P {
    const from = tellGlove(a, 1);
    const to = impact(a);
    const q = p * p * (1.6 - 0.6 * p); // accelerates toward the player
    const rr = lerp(from.r, to.r, Math.pow(p, 1.3));
    if (a.kind === 'hook') {
      const c = { x: cx + a.side * 0.41 * w, y: headY + 0.16 * ph };
      const m = 1 - q;
      return {
        x: m * m * from.x + 2 * m * q * c.x + q * q * to.x,
        y: m * m * from.y + 2 * m * q * c.y + q * q * to.y,
        r: rr,
      };
    }
    return { x: lerp(from.x, to.x, q), y: lerp(from.y, to.y, q), r: rr };
  }

  const requiredDir = (a: Attack): Dir | null =>
    a.kind === 'straight' ? (a.side > 0 ? 'left' : 'right') : a.kind === 'hook' ? 'down' : a.kind === 'upper' ? 'up' : null;

  const flightP = (a: Attack, t0: number): number => clamp((t0 - a.launchAt) / a.travel, 0, 1);

  // ---- attacks ------------------------------------------------------------------------------

  function startAttack(t0: number, second: boolean): void {
    const L = stair.level;
    const k = stair.k;
    const kinds: Kind[] = ['straight'];
    if (L >= 4) kinds.push('straight', 'hook', 'upper');
    if (L >= 7) kinds.push('body', 'body');
    const kind = kinds[Math.floor(rng() * kinds.length)];
    const feint = !second && L >= 7 && !lastFeint && rng() < (L >= 9 ? 0.25 : 0.18);
    lastFeint = feint;
    const tell = lerp(260, 120, k);
    const startT = t0;
    atk = {
      kind,
      feint,
      side: rng() < 0.5 ? -1 : 1,
      tellAt: startT,
      tell,
      launchAt: startT + tell,
      travel: lerp(750, 320, k),
      level: L,
      hint: clamp(5 - L, 0, 1),
      dbl: !second && !feint && L >= 9 && rng() < 0.3,
    };
  }

  function pauseFrom(t0: number): void {
    const k = stair.k;
    nextAt = t0 + randRange(rng, lerp(900, 450, k), lerp(1600, 900, k));
  }

  function record(rt: number | null, correct: boolean, level: number): void {
    trials.push({ rtMs: rt, correct, level });
    stair.record(correct);
    if (correct) hits++;
  }

  const budget = (): boolean => cfg.maxTrials == null || trials.length < cfg.maxTrials;

  function defended(a: Attack, t0: number, rt: number): void {
    const g = flyGlove(a, flightP(a, t0));
    fx.hit();
    effects.burst(X(g.x), g.y, t0, g.r * 0.8);
    record(rt, true, a.level);
    atk = null;
    if (a.dbl && budget()) {
      pendingDouble = true;
      nextAt = t0 + lerp(320, 200, stair.k);
    } else if (budget()) counterAt = t0 + 100;
    else pauseFrom(t0);
  }

  function landed(a: Attack, t0: number, rt: number | null): void {
    const g = flyGlove(a, flightP(a, t0));
    fx.miss();
    effects.cross(X(g.x), g.y, t0, 26 * sc);
    effects.ring(X(g.x), g.y, t0, g.r * 0.7, theme.stop);
    marks.push({ x: g.x, y: g.y, r: g.r, t0 });
    record(rt, false, a.level);
    atk = null;
    pendingDouble = false;
    pauseFrom(t0);
  }

  const wrongTap = (x: number, y: number, t0: number): void => {
    falseTaps++;
    fx.miss();
    effects.cross(X(x), y, t0);
  };

  function spawnCounter(t0: number): void {
    const k = stair.k;
    const head = rng() < 0.5;
    counter = {
      x: cx,
      y: head ? headY : top + 0.5 * ph,
      r: lerp(44, 34, k) * sc,
      onset: t0,
      life: lerp(950, 450, k),
      level: stair.level,
    };
    counterAt = -1;
  }

  // ---- input --------------------------------------------------------------------------------

  return {
    pointerDown(px, y, t0) {
      const x = X(px);
      const a = atk;
      const d: Down = { x, y, t: t0, atk: a, done: false };
      down = d;
      const c = counter;
      if (c) {
        d.done = true;
        if (Math.hypot(x - c.x, y - c.y) <= hitRadius(c.r)) {
          const rt = t0 - c.onset;
          if (rt >= ANTICIPATION_MS) {
            fx.hit();
            effects.burst(X(c.x), c.y, t0, c.r);
            record(rt, true, c.level);
            counter = null;
            pauseFrom(t0);
            return;
          }
        }
        wrongTap(x, y, t0);
        return;
      }
      if (!a) return; // idle: judged on lift
      d.done = true;
      const rt = t0 - a.launchAt;
      if (rt < ANTICIPATION_MS) {
        wrongTap(x, y, t0); // during the tell (or the instant after)
        return;
      }
      if (a.feint) {
        if (rt < FEINT_WINDOW) {
          fx.miss();
          effects.cross(X(x), y, t0, 24 * sc);
          record(rt, false, a.level);
          atk = null;
          pauseFrom(t0);
        }
        return;
      }
      if (a.kind === 'body') {
        const g = flyGlove(a, flightP(a, t0));
        if (Math.hypot(x - g.x, y - g.y) <= hitRadius(g.r)) defended(a, t0, rt);
        else wrongTap(x, y, t0);
        return;
      }
      d.done = false; // swipe defence: judged when the finger lifts
    },

    pointerUp(px, y, t0) {
      const d = down;
      down = null;
      if (!d || d.done) return;
      const x = X(px);
      const dx = x - d.x;
      const dy = y - d.y;
      if (Math.hypot(dx, dy) < SWIPE_MIN) {
        wrongTap(d.x, d.y, t0);
        return;
      }
      const a = d.atk;
      if (!a || a !== atk || a.feint) return;
      if (d.t >= a.launchAt + a.travel) return;
      const dir: Dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
      const rt = d.t - a.launchAt;
      if (dir === requiredDir(a)) defended(a, t0, rt);
      else landed(a, t0, rt);
    },

    update(t0) {
      now = t0;
      if (nextAt < 0) nextAt = t0 + 800;
      const a = atk;
      if (a) {
        if (a.feint) {
          if (t0 >= a.launchAt + FEINT_WINDOW) {
            record(null, true, a.level);
            atk = null;
            pauseFrom(t0);
          }
        } else if (t0 >= a.launchAt + a.travel) {
          const d = down;
          const holding = d && !d.done && d.atk === a && d.t < a.launchAt + a.travel && t0 < a.launchAt + a.travel + 700;
          if (!holding) landed(a, t0, null);
        }
      }
      if (counter && t0 - counter.onset >= counter.life) {
        effects.ring(X(counter.x), counter.y, t0, counter.r, theme.stop);
        record(null, false, counter.level);
        counter = null;
        pauseFrom(t0);
      }
      if (counterAt >= 0 && t0 >= counterAt && !atk && !counter) spawnCounter(t0);
      if (!atk && !counter && counterAt < 0 && t0 >= nextAt && budget()) {
        startAttack(t0, pendingDouble);
        pendingDouble = false;
      }
    },

    render(ctx) {
      LS = mir ? 1 : -1;
      ctx.save();
      if (mir) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      drawBackdrop(ctx);
      drawOpponent(ctx);
      drawFade(ctx);
      if (atk && !atk.feint && now >= atk.launchAt) drawFlight(ctx, atk);
      for (let i = marks.length - 1; i >= 0; i--) {
        const m = marks[i];
        const age = (now - m.t0) / 450;
        if (age >= 1) {
          marks.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = 0.5 * (1 - age);
        ctx.fillStyle = theme.stop;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r * 0.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (counter) drawCounter(ctx, counter);
      ctx.restore();
      if (counter) {
        ctx.save();
        ctx.font = `800 13px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = theme.go;
        ctx.fillText(t('box.def.counter'), X(counter.x), counter.y - counter.r - 16);
        ctx.restore();
      }
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('boxDefense', trials, falseTaps),
  };

  // ---- drawing ------------------------------------------------------------------------------

  function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: Dir, len: number, alpha: number): void {
    const dx = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
    const dy = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
    const x1 = x + (dx * len) / 2;
    const y1 = y + (dy * len) / 2;
    const x0 = x - (dx * len) / 2;
    const y0 = y - (dy * len) / 2;
    const hd = 20 * sc;
    ctx.save();
    ctx.globalAlpha = alpha;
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

  /** How far the tell pose is developed: 0 at guard, 1 loaded. Feints snap back after the tell. */
  function tellAmount(a: Attack): number {
    if (now < a.launchAt) return clamp((now - a.tellAt) / a.tell, 0, 1);
    if (a.feint) return clamp(1 - (now - a.launchAt) / 160, 0, 1);
    return clamp(1 - (now - a.launchAt) / 150, 0, 1);
  }

  function kindPole(k: Kind, s: number): V3 {
    if (k === 'hook') return { x: s * 1, y: -0.45, z: -0.9 };
    if (k === 'upper') return { x: s * 0.5, y: 1, z: -0.3 };
    if (k === 'body') return { x: s * 0.3, y: 1, z: 0.1 };
    return { x: s * 0.3, y: 1, z: -0.2 };
  }

  function unproj(p: { x: number; y: number }, k: number): V3 {
    return { x: cx + (p.x - cx) / k, y: yS0 + (p.y - yS0) / k, z: zOf(k) };
  }

  interface ArmG {
    S: V & { k: number };
    E: V & { k: number };
    W: V & { k: number };
    over: V3;
  }

  function solveArm(rig: Rig, i: number, hand: { x: number; y: number; r: number }, pole: V3): ArmG {
    const kh = clamp(hand.r / gloveBase, 0.6, 5);
    const T = unproj(hand, kh);
    const S = rig.sh3[i];
    const dir = vnorm(vsub(T, S));
    const off = gloveBase * 0.8;
    const res = ik3(S, vsub(T, vmul(dir, off)), L1, L2, pole);
    return { S: rig.sh[i], E: rig.pr(res.E), W: rig.pr(res.W), over: vmul(dir, Math.max(0, res.over)) };
  }

  function drawOpponent(ctx: CanvasRenderingContext2D): void {
    const dt = clamp(now - vis.t, 0, 60);
    vis.t = now;
    const fol = (c: number, t: number, tau: number): number => c + (t - c) * (1 - Math.exp(-dt / tau));
    const a = atk;
    if (a) vis.last = a;
    const la = vis.last;
    const s = la ? la.side : 1;
    // ---- target pose from the attack ----
    let tw = -0.15 + 0.05 * Math.sin(now / 900);
    let dipP = 0;
    let dipO = 0;
    let drop = 0.05 * H * Math.sin(now / 310);
    let hx = 0;
    let hy = 0;
    let roll = 0;
    let lx = 0.16 * H * Math.sin(now / 840);
    let lz = 0;
    const wT = [0, 0];
    if (a) {
      const tp = easeOutCubic(clamp((now - a.tellAt) / a.tell, 0, 1));
      const launched = now >= a.launchAt;
      const fl = launched ? (a.feint ? clamp((now - a.launchAt) / 160, 0, 1) : easeOutCubic(clamp(flightP(a, now) * 1.7, 0, 1))) : 0;
      const load = launched ? 1 - fl : tp;
      const fwd = a.feint ? 0 : fl;
      const k = a.kind;
      const coil = k === 'hook' ? 0.38 : 0.36;
      const fw = k === 'hook' ? 0.8 : k === 'upper' ? 0.36 : k === 'body' ? 0.3 : 0.52;
      tw += s * (fw * fwd - coil * load);
      dipP = (k === 'upper' ? 0.8 : k === 'hook' ? 0.5 : 0.8) * H * load - 0.25 * H * fwd;
      dipO = (k === 'upper' ? 0.32 : -0.08) * H * load + 0.1 * H * fwd;
      if (k === 'upper') drop += 0.32 * H * load - 0.12 * H * fwd;
      if (k === 'body') {
        const hold = load + 0.7 * fwd;
        drop += 0.58 * H * hold;
        hy += 0.18 * H * hold;
      }
      hx = -s * (0.2 * load + 0.34 * fwd) * H;
      roll = -s * (0.07 * load + 0.12 * fwd);
      lx += -s * (k === 'hook' ? 0.5 : 0.18) * H * load + s * 0.2 * H * fwd;
      lz = 0.5 * H * fwd;
      wT[s < 0 ? 0 : 1] = launched ? 1 : tp;
    }
    const tau = a ? 22 : 90;
    vis.tw = fol(vis.tw, tw, tau);
    vis.dip[s < 0 ? 0 : 1] = fol(vis.dip[s < 0 ? 0 : 1], dipP, tau);
    vis.dip[s < 0 ? 1 : 0] = fol(vis.dip[s < 0 ? 1 : 0], dipO, tau);
    vis.drop = fol(vis.drop, drop, tau);
    vis.hx = fol(vis.hx, hx, tau);
    vis.hy = fol(vis.hy, hy, tau);
    vis.roll = fol(vis.roll, roll, tau);
    vis.lx = fol(vis.lx, lx, tau);
    vis.lz = fol(vis.lz, lz, tau);
    vis.w[0] = fol(vis.w[0], wT[0], 60);
    vis.w[1] = fol(vis.w[1], wT[1], 60);
    // ---- gloves: the logic drives the punching one; the other holds the guard ----
    for (const sd of [-1, 1] as Side[]) {
      const i = sd < 0 ? 0 : 1;
      if (a && a.side === sd) vis.g[i] = a.feint || now < a.launchAt ? { ...tellGlove(a, tellAmount(a)) } : { ...flyGlove(a, flightP(a, now)) };
      else {
        const gp = guardP(sd);
        const c = vis.g[i];
        vis.g[i] = { x: fol(c.x, gp.x, 70), y: fol(c.y, gp.y, 70), r: fol(c.r, gp.r, 70) };
      }
    }
    // ---- skeleton ----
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
      drop: vis.drop,
      headX: vis.hx,
      headY: vis.hy,
      roll: vis.roll,
      hipX: -vis.lx * 0.6,
    };
    const poleFor = (i: number): V3 => {
      const sd = i === 0 ? -1 : 1;
      const g: V3 = { x: sd * 0.3, y: 1, z: 0.9 };
      const kp = kindPole(la ? la.kind : 'straight', sd);
      const wgt = clamp(vis.w[i], 0, 1);
      return vadd(vmul(g, 1 - wgt), vmul(kp, wgt));
    };
    // first pass: how far must the shoulders follow the gloves?
    let rig = makeRig(rigIn);
    let pull: V3 = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 2; i++) pull = vadd(pull, solveArm(rig, i, vis.g[i], poleFor(i)).over);
    const pl = vlen(pull);
    if (pl > 2.4 * H) pull = vmul(pull, (2.4 * H) / pl);
    rigIn.lean = vadd(rigIn.lean, pull);
    rig = makeRig(rigIn);
    // ---- draw, far to near ----
    ctx.save();
    ctx.lineJoin = 'round';
    drawLower(ctx, rig, figBottom, skinM, trunkM, bandM, false);
    drawTorso(ctx, rig, skinM, 'skin');
    drawNeck(ctx, rig, skinM);
    drawHead(ctx, rig, { skin: skinM, hair: '#17110f', gear: gearM, stubble: 0, mood: 1 });
    const order = [0, 1].sort((p, q) => vis.g[p].r - vis.g[q].r);
    for (const i of order) {
      const sd = i === 0 ? -1 : 1;
      const hand = vis.g[i];
      const g = solveArm(rig, i, hand, poleFor(i));
      const kS = g.S.k;
      ball(ctx, g.S, 0.58 * H * kS, skinM);
      limb(ctx, g.S, 0.5 * H * kS, g.E, 0.37 * H * g.E.k, skinM);
      ball(ctx, g.E, 0.37 * H * g.E.k, skinM, false);
      limb(ctx, g.E, 0.39 * H * g.E.k, g.W, 0.28 * H * g.W.k, skinM);
      // flight trail
      if (a && a.side === sd && !a.feint && now >= a.launchAt) {
        const g0 = flyGlove(a, Math.max(0, flightP(a, now) - 0.18));
        ctx.save();
        ctx.strokeStyle = 'rgba(77,184,255,0.28)';
        ctx.lineWidth = hand.r * 0.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(g0.x, g0.y);
        ctx.lineTo(hand.x, hand.y);
        ctx.stroke();
        ctx.restore();
      }
      let ang = Math.atan2(hand.y - g.E.y, hand.x - g.E.x);
      if (Math.hypot(hand.x - g.E.x, hand.y - g.E.y) < hand.r * 0.5) ang = -Math.PI / 2;
      const rot = ang + Math.PI / 2;
      const inner = -sd * Math.cos(rot);
      const kh = hand.r / gloveBase;
      const isBody = !!(a && a.side === sd && a.kind === 'body' && !a.feint && now >= a.launchAt);
      if (isBody) {
        ctx.save();
        ctx.strokeStyle = theme.go;
        ctx.lineWidth = 4;
        ctx.shadowColor = theme.go;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(hand.x, hand.y, hand.r + 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      drawGlove(ctx, hand.x, hand.y, hand.r * 1.1, ang, inner >= 0 ? 1 : -1, gloveM, cuffM, clamp((kh - 1.3) / 1.5, 0, 0.8));
    }
    ctx.restore();
  }

  function drawFlight(ctx: CanvasRenderingContext2D, a: Attack): void {
    const dir = requiredDir(a);
    if (dir && a.hint > 0) arrow(ctx, cx - a.side * 0.25 * w, top + 0.68 * ph, dir, 70 * sc, a.hint);
  }

  function drawBackdrop(ctx: CanvasRenderingContext2D): void {
    const g = ctx.createRadialGradient(cx, headY + 2.6 * H, 0, cx, headY + 2.6 * H, 0.95 * w);
    g.addColorStop(0, 'rgba(60,84,116,0.55)');
    g.addColorStop(0.6, 'rgba(30,44,64,0.28)');
    g.addColorStop(1, 'rgba(11,15,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, top, w, figBottom - top);
  }

  function drawFade(ctx: CanvasRenderingContext2D): void {
    const g = ctx.createLinearGradient(0, figBottom - 90, 0, figBottom);
    g.addColorStop(0, 'rgba(11,15,20,0)');
    g.addColorStop(1, 'rgba(11,15,20,0.96)');
    ctx.fillStyle = g;
    ctx.fillRect(0, figBottom - 90, w, 90);
  }

  function drawCounter(ctx: CanvasRenderingContext2D, c: Counter): void {
    const age = now - c.onset;
    const r = c.r * (0.75 + 0.25 * clamp(age / 80, 0, 1));
    ctx.save();
    ctx.shadowColor = theme.go;
    ctx.shadowBlur = 16;
    ctx.fillStyle = theme.go;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = theme.go;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r + 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = theme.bg;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r * 0.55, 0, Math.PI * 2);
    ctx.moveTo(c.x - r * 0.85, c.y);
    ctx.lineTo(c.x + r * 0.85, c.y);
    ctx.moveTo(c.x, c.y - r * 0.85);
    ctx.lineTo(c.x, c.y + r * 0.85);
    ctx.stroke();
    ctx.restore();
  }
}

export const boxDefense: GameDef = {
  id: 'boxDefense',
  nameKey: 'game.boxDefense.name',
  tutorialKeys: ['game.boxDefense.tut1', 'game.boxDefense.tut2', 'game.boxDefense.tut3'],
  create,
};
