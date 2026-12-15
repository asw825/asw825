import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { ANTICIPATION_MS, lerp, randRange } from '../core/timing';
import { t as tr } from '../i18n';
import { FONT, theme } from '../ui/theme';
import { Effects } from './draw';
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

function mix(a: Pose, b: Pose, k: number): Pose {
  const o = { ...a };
  for (const key of KEYS) o[key] = a[key] + (b[key] - a[key]) * k;
  return o;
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

type PostureKind = 'step' | 'hands' | 'tall' | 'low' | 'away' | 'back' | 'trap';
const OPENINGS: PostureKind[] = ['step', 'hands', 'tall'];
const HOLDS: PostureKind[] = ['low', 'away', 'back'];
const HINT: Partial<Record<PostureKind, string>> = {
  step: 'game.shotTiming.hint.step',
  hands: 'game.shotTiming.hint.hands',
  tall: 'game.shotTiming.hint.tall',
};

function posture(kind: PostureKind, n: Pose, ld: number): Pose {
  const base = { ...n, ld };
  switch (kind) {
    case 'step': // steps in: lead leg planted and heavy, hips not lowered
      return { ...base, step: 1, wt: 1, hip: 0.9, lean: 0.2, sc: 1.14, shift: ld * 18, tilt: ld * 8, hx0: -24, hy0: 4, hs0: 1.3, hx1: 24, hy1: 6, hs1: 1.3 };
    case 'hands': // reaching for the head: hands and elbows high, hips high
      return { ...base, step: -0.4, hip: 0.98, lean: 0, sc: 1.04, elb: 1, hx0: -38, hy0: -50, hs0: 1.6, hx1: 38, hy1: -50, hs1: 1.6 };
    case 'tall': // stands up: hips rise, torso upright, arms relaxed
      return { ...base, step: -0.4, hip: 1.08, lean: -0.28, sc: 1, hx0: -46, hy0: 50, hs0: 1, hx1: 46, hy1: 50, hs1: 1 };
    case 'low': // low heavy stance, hands down and forward
      return { ...base, step: 0.5, wt: 0.4, hip: 0.6, lean: 0.6, sc: 1.1, hx0: -26, hy0: 56, hs0: 1.35, hx1: 26, hy1: 56, hs1: 1.35 };
    case 'away': // backing off: smaller, farther up the screen
      return { ...base, step: -0.8, hip: 0.95, lean: 0.1, sc: 0.74, oy: -0.05, hx0: -21, hy0: 0, hs0: 0.95, hx1: 21, hy1: 0, hs1: 0.95 };
    case 'back': // hips back, arms stretched out wide
      return { ...base, step: 0.2, hip: 0.8, lean: 0.9, sc: 0.95, elb: 0.5, hx0: -62, hy0: 8, hs0: 1.9, hx1: 62, hy1: 8, hs1: 1.9 };
    default: // trap: hands go high like a reach, but hips stay low and back
      return { ...base, step: -0.4, hip: 0.62, lean: 0.5, sc: 1.04, elb: 1, hx0: -38, hy0: -50, hs0: 1.6, hx1: 38, hy1: -50, hs1: 1.6 };
  }
}

type CueType = 'open' | 'trap' | 'finish';
interface Cue {
  type: CueType;
  onset: number;
  life: number;
  level: number;
  side: number; // open: side of the leg to shoot at (0 = straight); finish: arrow direction
  dirMatters: boolean;
}

interface Overlay {
  kind: 'shoot' | 'sprawl';
  t0: number;
  release: number; // -1 = held until released
}

const SWIPE_MIN = 28;
const diagOf = (dx: number, dy: number): number => (Math.abs(dx) > 0.45 * Math.abs(dy) ? (dx < 0 ? -1 : 1) : 0);

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();

  const cx = w / 2;
  const G = h * 0.8;
  const u = Math.min((G - 105) / 190, w / 250);

  let kind: PostureKind = 'low';
  let ld = rng() < 0.5 ? -1 : 1;
  let from: Pose = neutral(0, ld);
  let postT0 = 0;
  let postTrans = 200;
  let nextAt = -1;
  let nonOpen = 0;
  let hintKey: string | null = null;
  let cue: Cue | null = null;
  let overlay: Overlay | null = null;
  let finishing = false; // timeline paused while the arrow is up
  let pendingFinish = false;
  let down: { x: number; y: number; t: number; used: boolean } | null = null;
  let now = 0;
  let hits = 0;
  let falseTaps = 0;
  let pose = neutral(0, ld);
  let geoNow = geo(pose);

  function recordTrial(rt: number | null, correct: boolean, level: number): void {
    trials.push({ rtMs: rt, correct, level });
    stair.record(correct);
    if (correct) hits++;
  }

  const target = (t: number): Pose => posture(kind, neutral(t, ld), ld);

  function figureXY(dx = 0, dy = -40): { x: number; y: number } {
    return { x: cx + (pose.ox + dx) * u, y: G + pose.oy * h + dy * u * pose.sc };
  }

  function startPosture(t: number): void {
    const k = stair.k;
    const lv = stair.level;
    const low = lv < 4;
    const forceOpen = low && nonOpen >= 2;
    const isOpen = forceOpen || rng() < 0.45;
    let pool: PostureKind[];
    if (isOpen) pool = OPENINGS;
    else pool = lv >= 6 && rng() < 0.35 ? ['trap'] : HOLDS;
    const choices = pool.filter((p) => p !== kind);
    from = pose;
    kind = choices[Math.floor(rng() * choices.length)];
    ld = rng() < 0.5 ? -1 : 1;
    postT0 = t;
    postTrans = randRange(rng, 160, 220);
    hintKey = null;
    const window = lerp(1150, 430, k) * randRange(rng, 0.94, 1.06);
    if (isOpen) {
      nonOpen = 0;
      const dirMatters = lv >= 4;
      cue = { type: 'open', onset: t, life: window, level: lv, side: kind === 'step' ? ld : 0, dirMatters };
      if (low) hintKey = HINT[kind] ?? null;
      nextAt = t + window;
    } else {
      nonOpen++;
      if (kind === 'trap') {
        cue = { type: 'trap', onset: t, life: window, level: lv, side: 0, dirMatters: false };
        nextAt = t + window;
      } else nextAt = t + randRange(rng, lerp(900, 450, k), lerp(1600, 850, k));
    }
  }

  function reaction(t: number, k: 'shoot' | 'sprawl', hold: boolean): void {
    overlay = { kind: k, t0: t, release: hold ? -1 : t + (k === 'shoot' ? 260 : 300) };
  }

  function falseTap(x: number, y: number, t: number, sprawl: boolean): void {
    falseTaps++;
    fx.miss();
    effects.cross(x, y, t);
    if (sprawl) reaction(t, 'sprawl', false);
  }

  function expire(t: number): void {
    const c = cue;
    if (!c) return;
    const end = c.onset + c.life;
    if (t < end) return;
    // A swipe that began before the deadline still counts: wait for the lift.
    if (down && !down.used && down.t >= c.onset + ANTICIPATION_MS && down.t < end && t - down.t < 900) return;
    cue = null;
    if (c.type === 'open') {
      recordTrial(null, false, c.level); // the opening closed unused
      fx.miss();
    } else if (c.type === 'trap') {
      recordTrial(null, true, c.level);
    } else {
      recordTrial(null, false, c.level);
      fx.miss();
      finishing = false;
      if (overlay) overlay.release = t;
      nextAt = t + 500;
    }
  }

  function update(t: number): void {
    now = t;
    if (nextAt < 0) {
      nextAt = t + 700;
      kind = 'low';
    }
    expire(t);
    if (pendingFinish && !cue) {
      pendingFinish = false;
      finishing = true;
      cue = { type: 'finish', onset: t, life: lerp(900, 480, stair.k), level: stair.level, side: rng() < 0.5 ? -1 : 1, dirMatters: true };
    }
    if (!finishing && !cue && t >= nextAt && !(cfg.maxTrials != null && trials.length >= cfg.maxTrials)) startPosture(t);
    else if (!finishing && cue && t >= nextAt) nextAt = t + 40; // a swipe is still being judged

    // pose for this frame
    let base = target(t);
    const q = (t - postT0) / postTrans;
    if (q < 1) base = mix(from, base, ease(q));
    let out = base;
    if (overlay) {
      const o = overlay;
      let e = ease((t - o.t0) / 180);
      if (o.release >= 0 && t > o.release) e = Math.min(e, 1 - ease((t - o.release) / 300));
      if (o.release >= 0 && t > o.release + 300) overlay = null;
      const n = neutral(t, ld);
      const rp: Pose =
        o.kind === 'shoot'
          ? { ...base, hip: 0.66, lean: 0.95, sc: 0.9, shift: 16, tilt: -ld * 20, ox: -ld * 14, hx0: -56, hy0: -6, hs0: 1.5, hx1: 56, hy1: -6, hs1: 1.5, elb: 0.5 }
          : { ...n, ld, hip: 0.44, lean: 1, sc: 1.55, oy: 0.1, step: 1, wt: 0.8, hx0: -30, hy0: 64, hs0: 1.9, hx1: 30, hy1: 64, hs1: 1.9 };
      out = mix(base, rp, Math.max(0, e));
    }
    pose = out;
    geoNow = geo(pose);
  }

  return {
    pointerDown(x, y, t) {
      down = { x, y, t, used: false };
    },

    pointerUp(x, y, t) {
      const d = down;
      down = null;
      if (!d || d.used) return;
      const dx = x - d.x;
      const dy = y - d.y;
      const c = cue;
      if (Math.hypot(dx, dy) < SWIPE_MIN) {
        falseTap(x, y, t, false);
        return;
      }
      if (!c || d.t < c.onset || d.t >= c.onset + c.life) {
        falseTap(x, y, t, true);
        return;
      }
      const rt = d.t - c.onset;
      if (rt < ANTICIPATION_MS) {
        falseTap(x, y, t, true);
        return;
      }
      cue = null;
      if (c.type === 'open') {
        const isUp = dy < 0 && -dy >= 0.5 * Math.abs(dx);
        const ok = isUp && (!c.dirMatters || diagOf(dx, dy) === c.side);
        recordTrial(rt, ok, c.level);
        if (ok) {
          fx.hit();
          const f = figureXY(c.side * 20, -30);
          effects.burst(f.x, f.y, t, 34 * u);
          if (c.level >= 5) {
            pendingFinish = true;
            reaction(t, 'shoot', true);
          } else reaction(t, 'shoot', false);
        } else {
          fx.miss();
          effects.cross(x, y, t);
          reaction(t, 'sprawl', false);
        }
        nextAt = Math.max(t + 420, now);
      } else if (c.type === 'trap') {
        falseTaps++;
        recordTrial(rt, false, c.level);
        fx.miss();
        effects.cross(x, y, t);
        reaction(t, 'sprawl', false);
      } else {
        const ok = dx * c.side > 0 && Math.abs(dx) >= 0.7 * Math.abs(dy);
        recordTrial(rt, ok, c.level);
        finishing = false;
        if (overlay) overlay.release = t;
        if (ok) {
          fx.hit();
          effects.burst(cx + c.side * w * 0.26, G + h * 0.06, t, 30);
        } else {
          fx.miss();
          effects.cross(x, y, t);
        }
        nextAt = t + 500;
      }
    },

    update(t) {
      update(t);
    },

    render(ctx) {
      drawFigure(ctx, geoNow, pose, u, cx, G + pose.oy * h);
      const c = cue;
      if (c && c.type === 'finish') drawArrow(ctx, cx + c.side * w * 0.26, G + h * 0.06, c.side, Math.min(46, w * 0.12), theme.go);
      if (hintKey && c && c.type === 'open') {
        const text = tr(hintKey);
        let size = 20;
        ctx.save();
        ctx.font = `700 ${size}px ${FONT}`;
        while (ctx.measureText(text).width > w - 32 && size > 12) {
          size -= 1;
          ctx.font = `700 ${size}px ${FONT}`;
        }
        ctx.fillStyle = theme.go;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, cx, h - 34);
        ctx.restore();
      }
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('shotTiming', trials, falseTaps),
  };
}

export const shotTiming: GameDef = {
  id: 'shotTiming',
  nameKey: 'game.shotTiming.name',
  tutorialKeys: ['game.shotTiming.tut1', 'game.shotTiming.tut2', 'game.shotTiming.tut3'],
  create,
};
