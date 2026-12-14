import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { ANTICIPATION_MS, clamp, lerp, randRange } from '../core/timing';
import { FONT, theme } from '../ui/theme';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

interface Circle {
  n: number;
  x: number;
  y: number;
}

interface Board {
  circles: Circle[];
  r: number;
  next: number;
  start: number;
  limit: number;
  /** Time taken off the board timer by wrong taps. */
  penalty: number;
  level: number;
}

const GAP = 8; // minimum free space between circles
const PENALTY_MS = 400;
const BAR_H = 6;
const MARK_MS = 700;

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();

  let board: Board | null = null;
  let spawnAt = -1;
  let now = 0;
  let falseTaps = 0;
  let hits = 0;
  let mark: { ok: boolean; t0: number } | null = null;

  const remaining = () => (cfg.maxTrials == null ? Infinity : cfg.maxTrials - trials.length);

  /** Random non-overlapping positions; jittered grid as a guaranteed fallback. */
  function place(n: number, r: number): [number, number][] {
    const x0 = r + 6;
    const x1 = w - r - 6;
    const y0 = BAR_H + 10 + r;
    const y1 = h - r - 8;
    const minD = 2 * r + GAP;
    for (let attempt = 0; attempt < 30; attempt++) {
      const pts: [number, number][] = [];
      let ok = true;
      for (let i = 0; i < n && ok; i++) {
        let placed = false;
        for (let tries = 0; tries < 200; tries++) {
          const x = randRange(rng, x0, x1);
          const y = randRange(rng, y0, y1);
          if (pts.every(([px, py]) => Math.hypot(x - px, y - py) >= minD)) {
            pts.push([x, y]);
            placed = true;
            break;
          }
        }
        ok = placed;
      }
      if (ok) return pts;
    }
    // fallback: one circle per grid cell, jittered inside the cell's free margin
    const cols = Math.max(1, Math.floor((x1 - x0) / minD) + 1);
    const rows = Math.ceil(n / cols);
    const cw = (x1 - x0) / cols;
    const ch = (y1 - y0) / rows;
    const cells: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const c = i % cols;
      const rw = Math.floor(i / cols);
      const jx = Math.max(0, (cw - minD) / 2);
      const jy = Math.max(0, (ch - minD) / 2);
      cells.push([x0 + cw * (c + 0.5) + randRange(rng, -jx, jx), y0 + ch * (rw + 0.5) + randRange(rng, -jy, jy)]);
    }
    return cells;
  }

  function spawn(t: number): void {
    const k = stair.k;
    const n = cfg.mode === 'tutorial' ? 4 : Math.round(lerp(5, 16, k));
    const allow = cfg.mode === 'tutorial' ? 2500 : lerp(1500, 620, k);
    let r = lerp(30, 20, k);
    let pts = place(n, r);
    // (place() always succeeds through its fallback; shrink only if the area is very small)
    if (r > 18 && !fits(pts, r)) {
      r = 18;
      pts = place(n, r);
    }
    const nums = Array.from({ length: n }, (_, i) => i + 1);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [nums[i], nums[j]] = [nums[j], nums[i]];
    }
    board = {
      circles: pts.map(([x, y], i) => ({ n: nums[i], x, y })),
      r,
      next: 1,
      start: t,
      limit: n * allow,
      penalty: 0,
      level: stair.level,
    };
  }

  function fits(pts: [number, number][], r: number): boolean {
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        if (Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < 2 * r + GAP - 0.01) return false;
    return true;
  }

  function endBoard(t: number, ok: boolean): void {
    const b = board;
    if (!b) return;
    const n = b.circles.length;
    trials.push({ rtMs: ok ? (t - b.start + b.penalty) / n : null, correct: ok, level: b.level });
    stair.record(ok);
    board = null;
    mark = { ok, t0: t };
    spawnAt = t + randRange(rng, 500, 900);
  }

  const timeLeft = (b: Board, t: number) => b.limit - (t - b.start) - b.penalty;

  function drawMark(ctx: CanvasRenderingContext2D, ok: boolean): void {
    const s = Math.min(w, h) * 0.12;
    const cx = w / 2;
    const cy = h / 2;
    ctx.save();
    ctx.strokeStyle = ok ? theme.go : theme.stop;
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (ok) {
      ctx.moveTo(cx - s, cy);
      ctx.lineTo(cx - s * 0.3, cy + s * 0.7);
      ctx.lineTo(cx + s, cy - s * 0.7);
    } else {
      ctx.moveTo(cx - s * 0.8, cy - s * 0.8);
      ctx.lineTo(cx + s * 0.8, cy + s * 0.8);
      ctx.moveTo(cx + s * 0.8, cy - s * 0.8);
      ctx.lineTo(cx - s * 0.8, cy + s * 0.8);
    }
    ctx.stroke();
    ctx.restore();
  }

  return {
    pointerDown(x, y, t) {
      const b = board;
      if (!b) {
        falseTaps++;
        fx.miss();
        effects.cross(x, y, t);
        return;
      }
      let best: Circle | null = null;
      let bestD = Infinity;
      for (const c of b.circles) {
        const d = Math.hypot(x - c.x, y - c.y);
        if (d <= hitRadius(b.r) && d < bestD) {
          best = c;
          bestD = d;
        }
      }
      if (!best) {
        falseTaps++;
        fx.miss();
        effects.cross(x, y, t);
        return;
      }
      if (best.n < b.next) return; // already tapped: ignore double taps
      if (t - b.start < ANTICIPATION_MS) {
        falseTaps++;
        fx.miss();
        effects.cross(x, y, t);
        return;
      }
      if (best.n === b.next) {
        b.next++;
        fx.hit();
        effects.ring(best.x, best.y, t, b.r, theme.go);
        if (b.next > b.circles.length) {
          hits++;
          endBoard(t, true);
        }
      } else {
        falseTaps++;
        fx.miss();
        effects.ring(best.x, best.y, t, b.r, theme.stop);
        b.penalty += PENALTY_MS;
        if (timeLeft(b, t) <= 0) endBoard(t, false);
      }
    },

    update(t) {
      now = t;
      if (spawnAt < 0) spawnAt = t + 700;
      if (board && timeLeft(board, t) <= 0) {
        fx.miss();
        endBoard(t, false);
      }
      if (!board && t >= spawnAt && remaining() > 0) {
        mark = null;
        spawn(t);
      }
    },

    render(ctx) {
      const b = board;
      if (b) {
        const frac = clamp(timeLeft(b, now) / b.limit, 0, 1);
        ctx.fillStyle = theme.line;
        ctx.fillRect(0, 0, w, BAR_H);
        ctx.fillStyle = frac < 0.25 ? theme.warn : theme.accent2;
        ctx.fillRect(0, 0, w * frac, BAR_H);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `700 ${Math.round(b.r * 0.95)}px ${FONT}`;
        for (const c of b.circles) {
          const done = c.n < b.next;
          ctx.save();
          ctx.globalAlpha = done ? 0.22 : 1;
          ctx.fillStyle = theme.panel;
          ctx.strokeStyle = theme.accent2;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(c.x, c.y, b.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = theme.text;
          ctx.fillText(String(c.n), c.x, c.y + 1);
          ctx.restore();
        }
      } else if (mark && now - mark.t0 < MARK_MS) {
        drawMark(ctx, mark.ok);
      }
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials && !(mark && now - mark.t0 < 350),
    result: () => buildResult('numberHunt', trials, falseTaps),
  };
}

export const numberHunt: GameDef = {
  id: 'numberHunt',
  nameKey: 'game.numberHunt.name',
  tutorialKeys: ['game.numberHunt.tut1', 'game.numberHunt.tut2', 'game.numberHunt.tut3'],
  create,
};
