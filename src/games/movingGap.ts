import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { strobeAlpha } from '../core/strobe';
import { ANTICIPATION_MS, clamp, lerp, randRange } from '../core/timing';
import { theme } from '../ui/theme';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

type Dir = 'up' | 'down' | 'left' | 'right';
const DIRS: readonly Dir[] = ['up', 'down', 'left', 'right'];
/** Canvas angle (clockwise from +x, y down) of each direction. */
const ANGLE: Record<Dir, number> = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };

const MIN_SWIPE = 24;
const GRACE_MS = 600;
const FEEDBACK_MS = 300;
const TRAIL_MS = 260;

interface Ring {
  gap: Dir;
  d: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dur: number;
  onset: number;
  level: number;
}

interface Feedback {
  gap: Dir;
  ok: boolean;
  swiped: Dir | null;
  t0: number;
}

interface Trail {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  ok: boolean;
  t0: number;
}

/** Landolt C: thick ring whose gap is as wide as the stroke. */
function drawLandolt(ctx: CanvasRenderingContext2D, x: number, y: number, d: number, gap: Dir, color: string): void {
  const stroke = d / 5;
  const r = d / 2 - stroke / 2;
  const half = Math.asin(Math.min(1, stroke / 2 / r));
  const a = ANGLE[gap];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = stroke;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(x, y, r, a + half, a + Math.PI * 2 - half);
  ctx.stroke();
  ctx.restore();
}

function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: Dir, size: number): void {
  const a = ANGLE[dir];
  const c = Math.cos(a);
  const s = Math.sin(a);
  const p = (u: number, v: number): [number, number] => [x + c * u - s * v, y + s * u + c * v];
  ctx.beginPath();
  let [px, py] = p(size, 0);
  ctx.moveTo(px, py);
  [px, py] = p(-size * 0.6, size * 0.8);
  ctx.lineTo(px, py);
  [px, py] = p(-size * 0.25, 0);
  ctx.lineTo(px, py);
  [px, py] = p(-size * 0.6, -size * 0.8);
  ctx.lineTo(px, py);
  ctx.closePath();
  ctx.fill();
}

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];

  let ring: Ring | null = null;
  let feedback: Feedback | null = null;
  let trail: Trail | null = null;
  let spawnAt = -1;
  let now = 0;
  let hits = 0;
  let falseTaps = 0;
  let down: { x: number; y: number } | null = null;

  const ringPos = (r: Ring, t: number): [number, number] => {
    const p = (t - r.onset) / r.dur;
    return [lerp(r.x0, r.x1, p), lerp(r.y0, r.y1, p)];
  };

  function spawn(t: number): void {
    const k = stair.k;
    const level = stair.level;
    const d = lerp(64, 30, k) * Math.min(1, w / 360);
    const dur = lerp(2400, 650, k);
    const gap = DIRS[Math.floor(rng() * 4)];
    const m = d * 0.5;
    let type = 'h';
    if (level >= 4) {
      const u = rng();
      type = u < 0.5 ? 'h' : u < 0.75 ? 'v' : 'd';
    }
    const flip = rng() < 0.5;
    const yBand = (): number => randRange(rng, h * 0.2, h * 0.8);
    const xBand = (): number => randRange(rng, w * 0.2, w * 0.8);
    let x0: number, y0: number, x1: number, y1: number;
    if (type === 'v') {
      const x = xBand();
      [x0, x1] = [x, x];
      [y0, y1] = flip ? [h + m, -m] : [-m, h + m];
    } else {
      [x0, x1] = flip ? [w + m, -m] : [-m, w + m];
      y0 = yBand();
      y1 = y0;
      if (type === 'd') {
        for (let i = 0; i < 12 && Math.abs(y1 - y0) < h * 0.2; i++) y1 = yBand();
      }
    }
    // Constant speed: the stated crossing time applies to a horizontal pass of the screen.
    const len = Math.hypot(x1 - x0, y1 - y0);
    const time = dur * (len / (w + 2 * m));
    ring = { gap, d, x0, y0, x1, y1, dur: time, onset: t, level };
  }

  function finish(t: number, swiped: Dir | null, rtMs: number | null, x: number, y: number): void {
    const r = ring;
    if (!r) return;
    const ok = swiped === r.gap;
    trials.push({ rtMs, correct: ok, level: r.level });
    stair.record(ok);
    if (ok) {
      hits++;
      fx.hit();
    } else fx.miss();
    feedback = { gap: r.gap, ok, swiped, t0: t };
    if (swiped && down) trail = { x0: down.x, y0: down.y, x1: x, y1: y, ok, t0: t };
    ring = null;
    spawnAt = t + FEEDBACK_MS + randRange(rng, 500, 1100);
  }

  return {
    pointerDown(x, y) {
      down = { x, y };
    },

    pointerUp(x, y, t) {
      const s = down;
      down = null;
      if (!s || !ring) return;
      const dx = x - s.x;
      const dy = y - s.y;
      if (Math.hypot(dx, dy) < MIN_SWIPE) return;
      const rt = t - ring.onset;
      if (rt < ANTICIPATION_MS) {
        falseTaps++;
        return;
      }
      const dir: Dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      finish(t, dir, rt, x, y);
    },

    update(t) {
      now = t;
      if (spawnAt < 0) spawnAt = t + 700;
      if (ring && t - ring.onset >= ring.dur + GRACE_MS) finish(t, null, null, 0, 0);
      if (feedback && t - feedback.t0 >= FEEDBACK_MS) feedback = null;
      if (trail && t - trail.t0 >= TRAIL_MS) trail = null;
      if (!ring && !feedback && t >= spawnAt && (cfg.maxTrials == null || trials.length < cfg.maxTrials)) spawn(t);
    },

    render(ctx) {
      const r = ring;
      if (r) {
        const [x, y] = ringPos(r, now);
        const over = now - r.onset - r.dur;
        ctx.save();
        ctx.globalAlpha = cfg.strobe ? strobeAlpha(now) : 1;
        drawLandolt(ctx, x, y, r.d, r.gap, theme.text);
        ctx.restore();
        if (over > 0) {
          // answer-now hint: four steady arrows around the centre, fading with the grace time
          const a = clamp(1 - over / GRACE_MS, 0.25, 1);
          ctx.save();
          ctx.globalAlpha = a * 0.8;
          ctx.fillStyle = theme.accent2;
          const o = Math.min(w, h) * 0.12;
          for (const dir of DIRS) {
            drawArrow(ctx, w / 2 + Math.cos(ANGLE[dir]) * o, h / 2 + Math.sin(ANGLE[dir]) * o, dir, 13);
          }
          ctx.restore();
        }
      }
      if (feedback) {
        const f = feedback;
        const col = f.ok ? theme.go : theme.stop;
        drawLandolt(ctx, w / 2, h / 2, 76, f.gap, col);
        if (f.swiped) {
          ctx.save();
          ctx.fillStyle = col;
          const o = 62;
          drawArrow(ctx, w / 2 + Math.cos(ANGLE[f.swiped]) * o, h / 2 + Math.sin(ANGLE[f.swiped]) * o, f.swiped, 12);
          ctx.restore();
        }
      }
      if (trail) {
        const p = clamp((now - trail.t0) / TRAIL_MS, 0, 1);
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.strokeStyle = trail.ok ? theme.go : theme.stop;
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(trail.x0, trail.y0);
        ctx.lineTo(trail.x1, trail.y1);
        ctx.stroke();
        ctx.restore();
      }
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials && !feedback,
    result: () => buildResult('movingGap', trials, falseTaps),
  };
}

export const movingGap: GameDef = {
  id: 'movingGap',
  nameKey: 'game.movingGap.name',
  tutorialKeys: ['game.movingGap.tut1', 'game.movingGap.tut2', 'game.movingGap.tut3'],
  supportsStrobe: true,
  create,
};
