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
}

const KEYS: (keyof Pose)[] = [
  'hip', 'lean', 'sc', 'ox', 'oy', 'shift', 'tilt', 'ld', 'step', 'lift', 'wt', 'elb',
  'hx0', 'hy0', 'hs0', 'hx1', 'hy1', 'hs1',
];

const ease = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const easeOut = (x: number): number => 1 - (1 - clamp(x, 0, 1)) ** 2;

function mix(a: Pose, b: Pose, k: number): Pose {
  const o = { ...a };
  for (const key of KEYS) o[key] = a[key] + (b[key] - a[key]) * k;
  return o;
}

/** Piecewise blend through keyframes [progress, pose], eased between each pair. */
function frames(p: number, list: [number, Pose][], fn: (x: number) => number = ease): Pose {
  if (p <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    if (p <= list[i][0]) {
      const [p0, a] = list[i - 1];
      const [p1, b] = list[i];
      return mix(a, b, fn((p - p0) / (p1 - p0)));
    }
  }
  return list[list.length - 1][1];
}

/** Idle stance with small weight shifts, so stillness is never a cue. */
function neutral(t: number, ld: number): Pose {
  const a = Math.sin(t / 760);
  const b = Math.sin(t / 1130 + 1);
  const c = Math.sin(t / 940 + 2.3);
  return {
    hip: 0.9 + 0.015 * b, lean: 0.25 + 0.05 * a, sc: 1, ox: 5 * a, oy: 0, shift: 4 * a, tilt: 3 * b, ld,
    step: 0.45 + 0.1 * c, lift: 0, wt: 0, elb: 0,
    hx0: -21 + 3 * b, hy0: -2 + 3 * a, hs0: 1.1, hx1: 21 - 3 * a, hy1: 0 + 3 * c, hs1: 1.1,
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

function geo(p: Pose): Geo {
  const lead = p.ld;
  const hipY = -80 * p.hip - 8;
  const H: V = [p.shift, hipY];
  const sw = 20 + (1 - p.hip) * 62;
  const footTo: V[] = [
    [lead * sw + p.shift * 0.3, p.step * 15 - p.lift * 14],
    [-lead * sw * 0.9 + p.shift * 0.3, -7],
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
    knee.push(r.k);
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

const COL = {
  legBack: '#47586f',
  legLead: '#7a8ea8',
  torso: '#62768f',
  belt: '#26354a',
  arm: '#a3b6cc',
  hand: '#e8eef5',
  head: '#c8d4e2',
  edge: '#0b0f14',
};

function limb(ctx: CanvasRenderingContext2D, pts: V[], w: number, col: string): void {
  ctx.strokeStyle = col;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

/** Canvas position and radius of a hand. */
function handScreen(g: Geo, p: Pose, i: number, u: number, cx: number, gy: number): { x: number; y: number; r: number } {
  const s = u * p.sc;
  return { x: cx + p.ox * u + g.hand[i][0] * s, y: gy + g.hand[i][1] * s, r: 9 * g.hs[i] * s };
}

function drawFigure(ctx: CanvasRenderingContext2D, g: Geo, p: Pose, u: number, cx: number, gy: number): void {
  ctx.save();
  ctx.translate(cx + p.ox * u, gy);
  ctx.scale(u * p.sc, u * p.sc);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.beginPath();
  ctx.ellipse(g.H[0] * 0.5, 2, 74, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  // back leg, then the lead leg (closer, larger, heavier when weighted)
  limb(ctx, [g.hipJ[1], g.knee[1], g.foot[1]], 14, COL.legBack);
  ctx.fillStyle = COL.legBack;
  ctx.beginPath();
  ctx.ellipse(g.foot[1][0], g.foot[1][1] + 3, 11, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  limb(ctx, [g.hipJ[0], g.knee[0], g.foot[0]], 15 + 8 * p.wt, COL.legLead);
  ctx.fillStyle = COL.legLead;
  ctx.beginPath();
  ctx.ellipse(g.foot[0][0], g.foot[0][1] + 3, 13 * (1 + 0.25 * Math.max(0, p.step)), 6, 0, 0, Math.PI * 2);
  ctx.fill();
  // torso
  ctx.fillStyle = COL.torso;
  ctx.strokeStyle = COL.torso;
  ctx.lineWidth = 12;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(g.S[0] - 27, g.S[1] + 4);
  ctx.lineTo(g.S[0] + 27, g.S[1] + 4);
  ctx.lineTo(g.H[0] + 15, g.H[1]);
  ctx.lineTo(g.H[0] - 15, g.H[1]);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  limb(ctx, [[g.H[0] - 20, g.H[1] + 1], [g.H[0] + 20, g.H[1] + 1]], 6, COL.belt);
  // neck and head
  limb(ctx, [g.S, g.head], 12, COL.head);
  ctx.fillStyle = COL.head;
  ctx.beginPath();
  ctx.arc(g.head[0], g.head[1], g.headR, 0, Math.PI * 2);
  ctx.fill();
  // arms and hands
  for (let i = 0; i < 2; i++) {
    limb(ctx, [g.shJ[i], g.elbow[i]], 11, COL.arm);
    limb(ctx, [g.elbow[i], g.hand[i]], 9, COL.arm);
  }
  for (let i = 0; i < 2; i++) {
    ctx.fillStyle = COL.hand;
    ctx.strokeStyle = COL.edge;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(g.hand[i][0], g.hand[i][1], 9 * g.hs[i], 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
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
    ...n, hip: 0.55, lean: 0.85, sc: 1.02, ox: 0, shift: 0, tilt: 0, step: 0.2, wt: 0.3, elb: 0,
    hx0: -40, hy0: 40, hs0: 1.25, hx1: 40, hy1: 40, hs1: 1.25,
  });

  /** Where the shot ends: fully dropped, driving in, filling the lower screen. */
  const arrived = (n: Pose, side: number): Pose => {
    const single = side !== 0;
    return {
      ...n, hip: 0.42, lean: 1, sc: 1.55, ox: side * 6, oy: 0.13, shift: side * 4, tilt: side * 8,
      step: 1, lift: 0, wt: 0.8, elb: 0,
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
    const withHand = (base: Pose, x: number, y: number, sz: number): Pose => {
      const o = { ...base };
      if (hi === 0) {
        o.hx0 = x;
        o.hy0 = y;
        o.hs0 = sz;
      } else {
        o.hx1 = x;
        o.hy1 = y;
        o.hs1 = sz;
      }
      return o;
    };
    if (m.kind === 'collar') {
      // hand rises to the player's head and neck: high, near the middle, big
      const peak = withHand({ ...n, lean: 0.38, sc: 1.08, tilt: s * 6, hip: 0.88 }, s * 12, -56, 2.1);
      if (m.fight) {
        const reach = 140 + m.life;
        if (el < reach) return mix(n, peak, ease(el / reach));
        return frames((el - reach) / (m.dur - reach), [[0, peak], [0.55, peak], [1, n]]);
      }
      return frames(p, [[0, n], [0.35, peak], [0.7, peak], [1, n]]);
    }
    if (m.kind === 'drag') {
      // hand reaches out at chest height, grabs the wrist, and pulls back to his hip
      const reach = withHand({ ...n, lean: 0.32, sc: 1.05 }, s * 62, 6, 1.8);
      const grab = withHand({ ...n, lean: 0.36, sc: 1.05 }, s * 62, 6, 1.5);
      const pull = withHand({ ...n, lean: 0.5, sc: 0.97, tilt: s * 16, shift: s * 8, hip: 0.86 }, s * 8, 60, 1.15);
      return frames(p, [[0, n], [0.3, reach], [0.45, grab], [0.75, pull], [1, n]]);
    }
    if (m.kind === 'step') {
      // a sidestep with a small lean: the whole figure slides, a foot lifts
      const peak = { ...n, ox: s * 36, tilt: s * 10, lean: 0.38, hip: 0.86, lift: 0.9 };
      const out = frames(p, [[0, n], [0.5, peak], [1, { ...n, ox: s * 4 }]]);
      out.lift = Math.sin(Math.PI * p) * 0.9;
      return out;
    }
    // level-change fake: hips dip a third of the way, fast, and come straight back up
    const dip: Pose = {
      ...n, hip: 0.74, lean: 0.55, sc: 1.04, hy0: 22, hy1: 24, hs0: 1.2, hs1: 1.2,
    };
    return frames(p, [[0, n], [0.38, dip], [1, n]], (x) => (x < 0.5 ? easeOut(x) : ease(x)));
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

  const shotE = (t: number): number => Math.pow(clamp((t - shot!.start) / shot!.dur, 0, 1), 1.6);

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
    else if (mode === 'shot') raw = mix(n, arrived(n, shot!.side), shotE(t));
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
