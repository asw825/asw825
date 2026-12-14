import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { strobeAlpha } from '../core/strobe';
import { ANTICIPATION_MS, clamp, lerp, randRange } from '../core/timing';
import { theme } from '../ui/theme';
import { Effects } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

type StickState = 'hang' | 'fall' | 'back';

interface Stick {
  x: number;
  state: StickState;
  /** fall */
  onset: number;
  level: number;
  accel: number; // px / ms^2
  /** 'back': time the stick started returning */
  backAt: number;
  wobbleAt: number;
  wobbleDur: number;
  wobbleAmp: number;
}

interface Ghost {
  x: number;
  y: number;
  t0: number;
  fromY: number;
}

const BACK_MS = 260;

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();

  const railY = Math.round(h * 0.06);
  const stickLen = h * 0.22;
  const stickW = 18;
  const hangY = railY + 12; // top of a hanging stick
  const halfHit = Math.max(28, stickW / 2 + 10);
  const pad = 14;

  let sticks: Stick[] = [];
  let ghosts: Ghost[] = [];
  let marks: { x: number; y: number; t0: number; fromY: number }[] = [];
  let now = 0;
  let waitUntil = -1;
  let falseTaps = 0;
  let hits = 0;
  let started = false;

  const wantCount = () => (stair.level >= 6 ? 5 : 4);

  function layout(): void {
    const n = wantCount();
    const m = Math.max(12, w * 0.08);
    sticks = [];
    for (let i = 0; i < n; i++) {
      sticks.push({
        x: m + ((w - 2 * m) * (i + 0.5)) / n,
        state: 'hang',
        onset: 0,
        level: 1,
        accel: 0,
        backAt: 0,
        wobbleAt: -1e9,
        wobbleDur: 0,
        wobbleAmp: 0,
      });
    }
  }
  layout();

  const fallDist = () => h - hangY;
  const topAt = (s: Stick, t: number) => {
    const tau = Math.max(0, t - s.onset);
    return hangY + 0.5 * s.accel * tau * tau;
  };

  const waitRange = (): [number, number] =>
    cfg.mode === 'tutorial' ? [800, 1500] : cfg.mode === 'test' ? [900, 2200] : [1000, 3000];

  const falling = () => sticks.filter((s) => s.state === 'fall');
  const idle = () => sticks.every((s) => s.state === 'hang');
  const remaining = () => (cfg.maxTrials == null ? Infinity : cfg.maxTrials - trials.length - falling().length);

  function scheduleWait(t: number, extra = 0): void {
    const [lo, hi] = waitRange();
    waitUntil = t + extra + randRange(rng, lo, hi);
  }

  function release(s: Stick, t: number): void {
    const T = lerp(1100, 330, stair.k);
    s.state = 'fall';
    s.onset = t;
    s.level = stair.level;
    s.accel = (2 * fallDist()) / (T * T);
  }

  function sendBack(s: Stick, t: number): void {
    s.state = 'back';
    s.backAt = t;
  }

  function resolve(s: Stick, t: number, rtMs: number | null, correct: boolean): void {
    trials.push({ rtMs, correct, level: s.level });
    stair.record(correct);
    sendBack(s, t);
    if (falling().length === 0) scheduleWait(t, BACK_MS);
  }

  function box(s: Stick, t: number): [number, number] {
    // union of the position at the tap time and at the last drawn frame
    const a = topAt(s, t);
    const b = topAt(s, now);
    return [Math.min(a, b) - pad, Math.max(a, b) + stickLen + pad];
  }

  function drawStick(ctx: CanvasRenderingContext2D, x: number, top: number, lit: boolean, alpha: number, rot: number): void {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, hangY - 4);
    ctx.rotate(rot);
    ctx.translate(0, top - (hangY - 4));
    const g = ctx.createLinearGradient(-stickW / 2, 0, stickW / 2, 0);
    if (lit) {
      g.addColorStop(0, '#8fcf20');
      g.addColorStop(0.45, theme.go);
      g.addColorStop(1, '#6fa516');
    } else {
      g.addColorStop(0, '#56677c');
      g.addColorStop(0.45, '#8a9bb0');
      g.addColorStop(1, '#46566a');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-stickW / 2, 0, stickW, stickLen, 6);
    ctx.fill();
    ctx.fillStyle = 'rgba(11,15,20,0.35)';
    for (let i = 1; i <= 3; i++) ctx.fillRect(-stickW / 2, (stickLen * i) / 4 - 2, stickW, 4);
    ctx.restore();
  }

  function wobbleAngle(s: Stick, t: number): number {
    const age = t - s.wobbleAt;
    if (age < 0 || age >= s.wobbleDur) return 0;
    return s.wobbleAmp * Math.sin(age / 18) * (1 - age / s.wobbleDur);
  }

  return {
    pointerDown(x, y, t) {
      // 1) falling stick
      let hit: Stick | null = null;
      let bestDx = Infinity;
      for (const s of falling()) {
        const [y0, y1] = box(s, t);
        const dx = Math.abs(x - s.x);
        if (dx <= halfHit && y >= y0 && y <= y1 && dx < bestDx) {
          hit = s;
          bestDx = dx;
        }
      }
      if (hit) {
        const rt = t - hit.onset;
        if (rt >= ANTICIPATION_MS) {
          const top = topAt(hit, t);
          fx.hit();
          hits++;
          effects.burst(hit.x, clamp(y, 0, h), t, 22);
          ghosts.push({ x: hit.x, y: top, t0: t, fromY: hangY });
          marks.push({ x: hit.x, y: top, t0: t, fromY: hangY });
          resolve(hit, t, rt, true);
          return;
        }
        falseTaps++;
        fx.miss();
        effects.cross(x, y, t);
        return;
      }
      // 2) hanging stick: false tap + wobble
      falseTaps++;
      fx.miss();
      for (const s of sticks) {
        if (s.state === 'hang' && Math.abs(x - s.x) <= halfHit && y >= railY && y <= hangY + stickLen + pad) {
          s.wobbleAt = t;
          s.wobbleDur = 260;
          s.wobbleAmp = 0.06;
          break;
        }
      }
      effects.cross(x, y, t);
    },

    update(t) {
      now = t;
      if (!started) {
        started = true;
        scheduleWait(t, -200);
      }
      // fallen out of view = miss
      for (const s of falling()) {
        if (topAt(s, t) >= h) {
          fx.miss();
          marks.push({ x: s.x, y: h - 6, t0: t, fromY: -1 });
          resolve(s, t, null, false);
        }
      }
      // returning sticks settle
      for (const s of sticks) if (s.state === 'back' && t - s.backAt >= BACK_MS) s.state = 'hang';

      if (idle() && t >= waitUntil) {
        if (wantCount() !== sticks.length) layout();
        if (remaining() <= 0) return;
        const fake = stair.level >= 6 && trials.length > 0 && rng() < 0.2;
        const order = sticks.map((_, i) => i).sort(() => rng() - 0.5);
        if (fake) {
          const s = sticks[order[0]];
          s.wobbleAt = t;
          s.wobbleDur = 300;
          s.wobbleAmp = 0.14;
          scheduleWait(t, 300);
          return;
        }
        let n = 1;
        if (stair.level >= 8 && rng() < 0.25) n = 2;
        n = Math.min(n, remaining());
        for (let i = 0; i < n; i++) release(sticks[order[i]], t);
      }
    },

    render(ctx) {
      // rail
      ctx.fillStyle = '#2b394b';
      ctx.beginPath();
      ctx.roundRect(w * 0.03, railY - 6, w * 0.94, 12, 6);
      ctx.fill();
      ctx.fillStyle = theme.line;
      ctx.fillRect(w * 0.03 + 8, railY - 6, w * 0.94 - 16, 3);
      for (const s of sticks) {
        ctx.fillStyle = '#56677c';
        ctx.beginPath();
        ctx.arc(s.x, railY + 6, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      // faint lane hints under hanging sticks
      for (const s of sticks) {
        if (s.state === 'back') {
          const p = clamp((now - s.backAt) / BACK_MS, 0, 1);
          drawStick(ctx, s.x, hangY - (1 - p) * stickLen * 0.35, false, p, 0);
        } else if (s.state === 'hang') {
          drawStick(ctx, s.x, hangY, false, 1, wobbleAngle(s, now));
        } else {
          drawStick(ctx, s.x, topAt(s, now), true, cfg.strobe ? strobeAlpha(now) : 1, 0);
        }
      }
      // caught: fading ghost + distance marker
      ghosts = ghosts.filter((g) => now - g.t0 < 220);
      for (const g of ghosts) {
        const p = (now - g.t0) / 220;
        drawStick(ctx, g.x, g.y, true, 0.5 * (1 - p), 0);
      }
      marks = marks.filter((m) => now - m.t0 < 450);
      for (const m of marks) {
        const a = 1 - (now - m.t0) / 450;
        ctx.save();
        ctx.globalAlpha = a * 0.8;
        if (m.fromY < 0) {
          ctx.fillStyle = theme.stop;
          ctx.fillRect(m.x - 22, m.y, 44, 5);
        } else {
          ctx.strokeStyle = theme.go;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 5]);
          ctx.beginPath();
          ctx.moveTo(m.x + 30, m.fromY);
          ctx.lineTo(m.x + 30, m.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(m.x + 22, m.y);
          ctx.lineTo(m.x + 38, m.y);
          ctx.stroke();
        }
        ctx.restore();
      }
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('stickDrop', trials, falseTaps),
  };
}

export const stickDrop: GameDef = {
  id: 'stickDrop',
  nameKey: 'game.stickDrop.name',
  tutorialKeys: ['game.stickDrop.tut1', 'game.stickDrop.tut2', 'game.stickDrop.tut3'],
  supportsStrobe: true,
  create,
};
