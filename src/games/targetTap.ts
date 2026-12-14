import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { strobeAlpha } from '../core/strobe';
import { ANTICIPATION_MS, clamp, lerp, randRange } from '../core/timing';
import { theme } from '../ui/theme';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

/**
 * Anchor points on the figure: u in -1..1 across its half-width, v in 0..1 down its height.
 * The first N entries are used at low levels, so the early ones are big, well-separated areas.
 */
const ANCHORS: readonly (readonly [number, number])[] = [
  [0, 0.1], // head
  [0, 0.52], // torso centre
  [-0.4, 0.62], // left ribs
  [0.4, 0.62], // right ribs
  [0, 0.2], // chin
  [-0.62, 0.38], // left shoulder
  [0.62, 0.38], // right shoulder
  [0, 0.72], // solar plexus
  [-0.45, 0.28], // left guard
  [0.45, 0.28], // right guard
  [-0.34, 0.86], // left hip
  [0.34, 0.86], // right hip
  [-0.3, 0.1], // left temple
  [0.3, 0.1], // right temple
  [-0.2, 0.46], // left chest
  [0.2, 0.46], // right chest
];

interface Dot {
  anchor: number;
  onset: number;
  life: number;
  r: number;
  level: number;
}

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();

  // Figure box
  const figW = w * 0.9;
  const figH = Math.min(h * 0.94, figW * 1.6);
  const cx = w / 2;
  const top = (h - figH) / 2;

  let dots: Dot[] = [];
  let spawnAt = -1;
  let now = 0;
  let falseTaps = 0;
  let hits = 0;
  let lastAnchor = -1;

  const swayAmp = (level: number) => clamp((level - 6) / 4, 0, 1) * Math.min(24, w * 0.06);
  const swayAt = (t: number) => (stair.level >= 7 ? Math.sin((t / 3600) * Math.PI * 2) * swayAmp(stair.level) : 0);
  const anchorPos = (i: number, t: number): [number, number] => [
    cx + ANCHORS[i][0] * (figW / 2) + swayAt(t),
    top + ANCHORS[i][1] * figH,
  ];

  const remaining = () => (cfg.maxTrials == null ? Infinity : cfg.maxTrials - trials.length - dots.length);

  function spawn(t: number): void {
    const k = stair.k;
    const level = stair.level;
    const nPos = Math.round(lerp(4, 16, k));
    let count = 1;
    if (level >= 5 && rng() < lerp(0.2, 0.45, (level - 5) / 5)) count = 2;
    count = Math.min(count, remaining());
    const r = lerp(34, 16, k) * Math.min(1, w / 360);
    const life = lerp(1600, 450, k);
    for (let n = 0; n < count; n++) {
      let anchor = -1;
      for (let tries = 0; tries < 30; tries++) {
        const a = Math.floor(rng() * nPos);
        if (a === lastAnchor || dots.some((d) => d.anchor === a)) continue;
        const [ax, ay] = anchorPos(a, t);
        const apart = dots.every((d) => {
          const [bx, by] = anchorPos(d.anchor, t);
          return Math.hypot(ax - bx, ay - by) > 3 * r + 12;
        });
        if (apart) {
          anchor = a;
          break;
        }
      }
      if (anchor < 0) anchor = (lastAnchor + 1) % nPos;
      dots.push({ anchor, onset: t, life, r, level });
    }
    if (dots.length) lastAnchor = dots[dots.length - 1].anchor;
  }

  function scheduleNext(t: number): void {
    const k = stair.k;
    spawnAt = t + randRange(rng, lerp(500, 150, k), lerp(900, 400, k));
  }

  function resolve(d: Dot, t: number, rtMs: number | null, correct: boolean): void {
    trials.push({ rtMs, correct, level: d.level });
    stair.record(correct);
    dots = dots.filter((x) => x !== d);
    if (dots.length === 0) scheduleNext(t);
  }

  function drawFigure(ctx: CanvasRenderingContext2D, t: number): void {
    const sx = swayAt(t);
    const X = (u: number) => cx + sx + u * (figW / 2);
    const Y = (v: number) => top + v * figH;
    const body = '#16202b';
    const arm = '#1c2835';
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // torso + shoulders
    ctx.fillStyle = body;
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(X(-0.14), Y(0.2));
    ctx.lineTo(X(-0.14), Y(0.25));
    ctx.bezierCurveTo(X(-0.45), Y(0.26), X(-0.8), Y(0.27), X(-0.82), Y(0.4));
    ctx.lineTo(X(-0.55), Y(0.97));
    ctx.lineTo(X(0.55), Y(0.97));
    ctx.lineTo(X(0.82), Y(0.4));
    ctx.bezierCurveTo(X(0.8), Y(0.27), X(0.45), Y(0.26), X(0.14), Y(0.25));
    ctx.lineTo(X(0.14), Y(0.2));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // head
    ctx.beginPath();
    ctx.ellipse(X(0), Y(0.105), figW * 0.115, figH * 0.092, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // centre line and chest hints
    ctx.strokeStyle = '#1f2b39';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(0.3));
    ctx.lineTo(X(0), Y(0.95));
    ctx.moveTo(X(-0.5), Y(0.4));
    ctx.quadraticCurveTo(X(-0.25), Y(0.46), X(0), Y(0.4));
    ctx.quadraticCurveTo(X(0.25), Y(0.46), X(0.5), Y(0.4));
    ctx.stroke();
    // guard-up arms: shoulder -> elbow -> glove
    for (const s of [-1, 1]) {
      ctx.strokeStyle = arm;
      ctx.lineWidth = figW * 0.085;
      ctx.beginPath();
      ctx.moveTo(X(s * 0.74), Y(0.33));
      ctx.lineTo(X(s * 0.68), Y(0.62));
      ctx.lineTo(X(s * 0.42), Y(0.3));
      ctx.stroke();
      ctx.strokeStyle = theme.line;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = arm;
      ctx.beginPath();
      ctx.arc(X(s * 0.42), Y(0.28), figW * 0.07, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  return {
    pointerDown(x, y, t) {
      let best: Dot | null = null;
      let bestD = Infinity;
      for (const d of dots) {
        const [dx, dy] = anchorPos(d.anchor, t);
        const dist = Math.hypot(x - dx, y - dy);
        if (dist <= hitRadius(d.r) && dist < bestD) {
          best = d;
          bestD = dist;
        }
      }
      if (best) {
        const rt = t - best.onset;
        if (rt >= ANTICIPATION_MS) {
          const [dx, dy] = anchorPos(best.anchor, t);
          fx.hit();
          hits++;
          effects.burst(dx, dy, t, best.r);
          resolve(best, t, rt, true);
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
      for (const d of [...dots]) {
        if (t - d.onset >= d.life) {
          const [dx, dy] = anchorPos(d.anchor, t);
          fx.miss();
          effects.ring(dx, dy, t, d.r, theme.stop);
          resolve(d, t, null, false);
        }
      }
      if (dots.length === 0 && t >= spawnAt && remaining() > 0) spawn(t);
    },

    render(ctx) {
      drawFigure(ctx, now);
      for (const d of dots) {
        const [dx, dy] = anchorPos(d.anchor, now);
        const age = now - d.onset;
        const left = clamp(1 - age / d.life, 0, 1);
        const pop = clamp(age / 90, 0, 1);
        const sa = cfg.strobe ? strobeAlpha(now) : 1;
        ctx.globalAlpha = sa;
        const r = d.r * (0.6 + 0.4 * pop);
        ctx.save();
        ctx.shadowColor = theme.go;
        ctx.shadowBlur = 14;
        ctx.fillStyle = theme.go;
        ctx.beginPath();
        ctx.arc(dx, dy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = 'rgba(11,15,20,0.35)';
        ctx.beginPath();
        ctx.arc(dx, dy, r * 0.4, 0, Math.PI * 2);
        ctx.fill();
        // shrinking ring: closes onto the dot as time runs out
        ctx.strokeStyle = left < 0.3 ? theme.warn : theme.go;
        ctx.globalAlpha = 0.85 * sa;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(dx, dy, d.r + 4 + d.r * 1.1 * left, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('targetTap', trials, falseTaps),
  };
}

export const targetTap: GameDef = {
  id: 'targetTap',
  nameKey: 'game.targetTap.name',
  tutorialKeys: ['game.targetTap.tut1', 'game.targetTap.tut2', 'game.targetTap.tut3'],
  supportsStrobe: true,
  create,
};
