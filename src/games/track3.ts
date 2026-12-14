import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { clamp, lerp, randRange } from '../core/timing';
import { theme } from '../ui/theme';
import { hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

type Phase = 'intro' | 'track' | 'select' | 'reveal';

const SHOW_MS = 1500;
const FADE_MS = 450;
const REVEAL_MS = 900;
const STEP_MS = 8;
const BALL_FILL = '#8fa3bd';

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  target: boolean;
  picked: boolean;
  turnAt: number;
}

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];

  const r = Math.min(22, w * 0.062);
  const top = 34; // room for the pick indicator
  const x0 = r + 6;
  const x1 = w - r - 6;
  const y0 = top + r;
  const y1 = h - r - 6;

  let balls: Ball[] = [];
  let phase: Phase = 'intro';
  let phaseT = -1; // game time the current phase started
  let startAt = -1;
  let cycleLevel = 1;
  let speed = 100;
  let trackMs = 4000;
  let nTargets = 3;
  let stopT = 0;
  let lastCorrect = false;
  let now = 0;
  let hits = 0;
  let simT = 0; // time already simulated while tracking

  function newCycle(t: number): void {
    const level = stair.level;
    const k = stair.k;
    cycleLevel = level;
    const n = level >= 8 ? 10 : level >= 3 ? 8 : 6;
    nTargets = level >= 9 ? 4 : level >= 3 ? 3 : 2;
    speed = lerp(55, 260, k);
    trackMs = cfg.mode === 'tutorial' ? 3000 : lerp(4000, 7000, k);
    balls = [];
    for (let i = 0; i < n; i++) {
      let x = (x0 + x1) / 2;
      let y = (y0 + y1) / 2;
      for (let tries = 0; tries < 200; tries++) {
        x = randRange(rng, x0, x1);
        y = randRange(rng, y0, y1);
        if (balls.every((b) => Math.hypot(b.x - x, b.y - y) > 2 * r + 14)) break;
      }
      const a = rng() * Math.PI * 2;
      balls.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, target: false, picked: false, turnAt: 0 });
    }
    // choose targets
    const idx = balls.map((_, i) => i).sort(() => rng() - 0.5);
    for (let i = 0; i < nTargets; i++) balls[idx[i]].target = true;
    phase = 'intro';
    phaseT = t;
    simT = 0;
  }

  function setHeading(b: Ball, a: number): void {
    b.vx = Math.cos(a) * speed;
    b.vy = Math.sin(a) * speed;
  }

  function step(dt: number, t: number): void {
    const s = dt / 1000;
    for (const b of balls) {
      if (t >= b.turnAt) {
        // gentle random change of heading so paths are not predictable
        if (b.turnAt > 0) setHeading(b, Math.atan2(b.vy, b.vx) + randRange(rng, -0.9, 0.9));
        b.turnAt = t + randRange(rng, 600, 1600);
      }
      b.x += b.vx * s;
      b.y += b.vy * s;
      if (b.x < x0) {
        b.x = x0;
        b.vx = Math.abs(b.vx);
      } else if (b.x > x1) {
        b.x = x1;
        b.vx = -Math.abs(b.vx);
      }
      if (b.y < y0) {
        b.y = y0;
        b.vy = Math.abs(b.vy);
      } else if (b.y > y1) {
        b.y = y1;
        b.vy = -Math.abs(b.vy);
      }
    }
    // elastic equal-mass collisions
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i];
        const c = balls[j];
        let dx = c.x - a.x;
        let dy = c.y - a.y;
        let dist = Math.hypot(dx, dy);
        const min = 2 * r + 2;
        if (dist >= min) continue;
        if (dist < 1e-6) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        const nx = dx / dist;
        const ny = dy / dist;
        const push = (min - dist) / 2;
        a.x -= nx * push;
        a.y -= ny * push;
        c.x += nx * push;
        c.y += ny * push;
        const rel = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (rel < 0) {
          a.vx += rel * nx;
          a.vy += rel * ny;
          c.vx -= rel * nx;
          c.vy -= rel * ny;
        }
      }
    }
    // keep speeds uniform so nothing can be told apart by speed
    for (const b of balls) setHeading(b, Math.atan2(b.vy, b.vx));
  }

  function nearestBall(x: number, y: number): Ball | null {
    let best: Ball | null = null;
    let bestD = Infinity;
    for (const b of balls) {
      const d = Math.hypot(x - b.x, y - b.y);
      if (d <= hitRadius(r) && d < bestD) {
        best = b;
        bestD = d;
      }
    }
    return best;
  }

  function lock(t: number): void {
    const ok = balls.every((b) => b.target === b.picked);
    trials.push({ rtMs: t - stopT, correct: ok, level: cycleLevel });
    stair.record(ok);
    lastCorrect = ok;
    if (ok) {
      hits++;
      fx.hit();
    } else fx.miss();
    phase = 'reveal';
    phaseT = t;
  }

  function drawBall(ctx: CanvasRenderingContext2D, b: Ball): void {
    const age = now - phaseT;
    let lime = 0; // 0..1 strength of the lime highlight
    let ringCol: string | null = null;
    let fill = BALL_FILL;
    let outlineOnly = false;
    if (phase === 'intro') {
      if (b.target) lime = 1;
    } else if (phase === 'track') {
      if (b.target) lime = clamp(1 - age / FADE_MS, 0, 1);
    } else if (phase === 'select') {
      if (b.picked) ringCol = theme.text;
    } else {
      if (b.target && b.picked) {
        fill = theme.go;
        ringCol = theme.go;
      } else if (!b.target && b.picked) {
        fill = theme.stop;
        ringCol = theme.stop;
      } else if (b.target) {
        outlineOnly = true;
        ringCol = theme.go;
      }
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (outlineOnly) {
      ctx.fillStyle = theme.bg;
      ctx.fill();
      ctx.strokeStyle = theme.go;
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    if (lime > 0) {
      ctx.globalAlpha = lime;
      ctx.shadowColor = theme.go;
      ctx.shadowBlur = 14;
      ctx.fillStyle = theme.go;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    if (ringCol && !outlineOnly) {
      ctx.save();
      ctx.strokeStyle = ringCol;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  return {
    pointerDown(x, y, t) {
      if (phase !== 'select') return;
      const b = nearestBall(x, y);
      if (!b) return;
      if (b.picked) b.picked = false;
      else {
        if (balls.filter((q) => q.picked).length >= nTargets) return;
        b.picked = true;
      }
      if (balls.filter((q) => q.picked).length === nTargets) lock(t);
    },

    update(t, dt) {
      now = t;
      if (startAt < 0) startAt = t + 500;
      if (phaseT < 0) {
        if (t < startAt) return;
        if (cfg.maxTrials != null && trials.length >= cfg.maxTrials) return;
        newCycle(t);
      }
      if (phase === 'intro') {
        if (t - phaseT >= SHOW_MS) {
          phase = 'track';
          phaseT = t;
          simT = 0;
        }
      } else if (phase === 'track') {
        let left = dt;
        while (left > 0) {
          const d = Math.min(STEP_MS, left);
          simT += d;
          step(d, phaseT + simT);
          left -= d;
        }
        if (t - phaseT >= trackMs) {
          phase = 'select';
          phaseT = t;
          stopT = t;
        }
      } else if (phase === 'reveal') {
        if (t - phaseT >= REVEAL_MS) {
          if (cfg.maxTrials != null && trials.length >= cfg.maxTrials) return;
          newCycle(t);
        }
      }
    },

    render(ctx) {
      // pick indicator: one pip per target, filled as picks are made
      if (phaseT >= 0) {
        const picked = balls.filter((b) => b.picked).length;
        const gap = 22;
        const sx = w / 2 - ((nTargets - 1) * gap) / 2;
        ctx.save();
        for (let i = 0; i < nTargets; i++) {
          ctx.beginPath();
          ctx.arc(sx + i * gap, 16, 6, 0, Math.PI * 2);
          if (phase === 'reveal') {
            ctx.fillStyle = lastCorrect ? theme.go : theme.stop;
            ctx.fill();
          } else if (i < picked) {
            ctx.fillStyle = theme.text;
            ctx.fill();
          } else {
            ctx.strokeStyle = theme.dim;
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
        ctx.restore();
      }
      for (const b of balls) drawBall(ctx, b);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials && phase === 'reveal' && now - phaseT >= REVEAL_MS,
    result: () => buildResult('track3', trials),
  };
}

export const track3: GameDef = {
  id: 'track3',
  nameKey: 'game.track3.name',
  tutorialKeys: ['game.track3.tut1', 'game.track3.tut2', 'game.track3.tut3'],
  create,
};
