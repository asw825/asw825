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
  const shY = headY + hr + 0.05 * ph;
  const guardR = 28 * sc;
  const guardX = (s: Side): number => cx + s * 0.15 * w;
  const guardY = headY + hr * 0.9;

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
      ctx.save();
      if (mir) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      drawOpponent(ctx);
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

  function drawGlove(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, thumbSide: number, ring: boolean): void {
    ctx.save();
    if (ring) {
      ctx.strokeStyle = theme.go;
      ctx.lineWidth = 4;
      ctx.shadowColor = theme.go;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(x, y, r + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle = '#4f5f74';
    ctx.beginPath();
    ctx.roundRect(x - r * 0.5, y + r * 0.6, r, r * 0.7, r * 0.15);
    ctx.fill();
    ctx.fillStyle = '#7d8ea5';
    ctx.strokeStyle = theme.accent2;
    ctx.lineWidth = Math.max(2, r * 0.06);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#9fb0c6';
    ctx.beginPath();
    ctx.arc(x + thumbSide * r * 0.62, y + r * 0.1, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.arc(x - r * 0.25, y - r * 0.3, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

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

  function drawOpponent(ctx: CanvasRenderingContext2D): void {
    const a = atk;
    const ta = a ? tellAmount(a) : 0;
    // shoulder dips: the punching side drops; an uppercut drops both
    let dipL = 0;
    let dipR = 0;
    if (a) {
      const amt = ta * 14 * sc;
      if (a.kind === 'upper') dipL = dipR = amt * 1.1;
      else if (a.side < 0) dipL = amt;
      else dipR = amt;
    }
    const bodyDrop = a && a.kind === 'upper' ? ta * 8 * sc : 0;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#10171f';
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 0.1 * w, headY + hr * 0.8 + bodyDrop);
    ctx.lineTo(cx + 0.1 * w, headY + hr * 0.8 + bodyDrop);
    ctx.lineTo(cx + 0.36 * w, shY + dipR);
    ctx.lineTo(cx + 0.32 * w, top + 0.92 * ph);
    ctx.lineTo(cx - 0.32 * w, top + 0.92 * ph);
    ctx.lineTo(cx - 0.36 * w, shY + dipL);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#131c26';
    ctx.beginPath();
    ctx.arc(cx, headY + bodyDrop, hr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // brow line so the head reads as facing the player
    ctx.strokeStyle = theme.line;
    ctx.beginPath();
    ctx.moveTo(cx - hr * 0.55, headY + bodyDrop - hr * 0.1);
    ctx.lineTo(cx + hr * 0.55, headY + bodyDrop - hr * 0.1);
    ctx.stroke();
    ctx.restore();
    // guard gloves (the punching one moves with the tell, or is in flight)
    for (const s of [-1, 1] as Side[]) {
      if (a && a.side === s) {
        if (!a.feint && now >= a.launchAt) continue;
        const g = tellGlove(a, ta);
        drawGlove(ctx, g.x, g.y, g.r, -s, false);
      } else {
        drawGlove(ctx, guardX(s), guardY, guardR, -s, false);
      }
    }
  }

  function drawFlight(ctx: CanvasRenderingContext2D, a: Attack): void {
    const p = flightP(a, now);
    const g = flyGlove(a, p);
    // short trail so the direction reads
    const g0 = flyGlove(a, Math.max(0, p - 0.18));
    ctx.save();
    ctx.strokeStyle = 'rgba(77,184,255,0.3)';
    ctx.lineWidth = g.r * 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(g0.x, g0.y);
    ctx.lineTo(g.x, g.y);
    ctx.stroke();
    ctx.restore();
    drawGlove(ctx, g.x, g.y, g.r, -a.side, a.kind === 'body');
    const dir = requiredDir(a);
    if (dir && a.hint > 0) arrow(ctx, cx - a.side * 0.25 * w, top + 0.68 * ph, dir, 70 * sc, a.hint);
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
