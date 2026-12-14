import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { ANTICIPATION_MS, lerp, randRange } from '../core/timing';
import { theme } from '../ui/theme';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

interface Stim {
  go: boolean;
  x: number;
  y: number;
  r: number;
  onset: number;
  life: number;
  level: number;
}

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();

  let stim: Stim | null = null;
  let spawnAt = -1;
  let now = 0;
  let falseTaps = 0;
  let hits = 0;
  let noGoStreak = 0;
  let count = 0;
  let lastX = w / 2;
  let lastY = h / 2;

  function spawn(t: number): void {
    const k = stair.k;
    const r = lerp(56, 32, k) * Math.min(1, w / 360);
    const life = lerp(1300, 480, k);
    const go = count === 0 || noGoStreak >= 2 || rng() >= 0.3;
    noGoStreak = go ? 0 : noGoStreak + 1;
    count++;
    const mx = r + 18;
    const y0 = h * 0.2 + r * 0.5;
    const y1 = h * 0.8 - r * 0.5;
    let x = w / 2;
    let y = h / 2;
    for (let i = 0; i < 20; i++) {
      x = randRange(rng, mx, w - mx);
      y = randRange(rng, y0, y1);
      if (Math.hypot(x - lastX, y - lastY) > 90) break;
    }
    lastX = x;
    lastY = y;
    stim = { go, x, y, r, onset: t, life, level: stair.level };
  }

  function end(t: number, rtMs: number | null, correct: boolean): void {
    if (!stim) return;
    trials.push({ rtMs, correct, level: stim.level });
    stair.record(correct);
    stim = null;
    const k = stair.k;
    spawnAt = t + randRange(rng, lerp(600, 300, k), lerp(1400, 800, k));
  }

  function drawStim(ctx: CanvasRenderingContext2D, s: Stim): void {
    const age = now - s.onset;
    const r = s.r * (0.75 + 0.25 * Math.min(1, age / 80));
    ctx.save();
    if (s.go) {
      ctx.shadowColor = theme.go;
      ctx.shadowBlur = 16;
      ctx.fillStyle = theme.go;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = theme.go;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 9, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = theme.stop;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = theme.stop;
      ctx.lineWidth = 4;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = theme.bg;
      ctx.lineWidth = Math.max(6, r * 0.24);
      ctx.lineCap = 'round';
      const d = r * 0.5;
      ctx.beginPath();
      ctx.moveTo(s.x - d, s.y - d);
      ctx.lineTo(s.x + d, s.y + d);
      ctx.moveTo(s.x + d, s.y - d);
      ctx.lineTo(s.x - d, s.y + d);
      ctx.stroke();
    }
    ctx.restore();
  }

  return {
    pointerDown(x, y, t) {
      const s = stim;
      if (s && Math.hypot(x - s.x, y - s.y) <= hitRadius(s.r)) {
        const rt = t - s.onset;
        if (!s.go) {
          falseTaps++;
          fx.miss();
          effects.cross(s.x, s.y, t, s.r * 0.6);
          end(t, rt, false);
          return;
        }
        if (rt >= ANTICIPATION_MS) {
          hits++;
          fx.hit();
          effects.burst(s.x, s.y, t, s.r);
          end(t, rt, true);
          return;
        }
      }
      falseTaps++;
      fx.miss();
      effects.cross(x, y, t);
    },

    update(t) {
      now = t;
      if (spawnAt < 0) spawnAt = t + 700;
      if (stim && t - stim.onset >= stim.life) {
        if (stim.go) {
          fx.miss();
          effects.ring(stim.x, stim.y, t, stim.r, theme.stop);
          end(t, null, false);
        } else {
          end(t, null, true);
        }
      }
      if (!stim && t >= spawnAt && (cfg.maxTrials == null || trials.length < cfg.maxTrials)) spawn(t);
    },

    render(ctx) {
      if (stim) drawStim(ctx, stim);
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('goNoGo', trials, falseTaps),
  };
}

export const goNoGo: GameDef = {
  id: 'goNoGo',
  nameKey: 'game.goNoGo.name',
  tutorialKeys: ['game.goNoGo.tut1', 'game.goNoGo.tut2', 'game.goNoGo.tut3'],
  create,
};
