import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { ANTICIPATION_MS, lerp, randRange } from '../core/timing';
import { FONT, theme } from '../ui/theme';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

type Phase = 'fix' | 'stim' | 'pos' | 'dir' | 'reveal';

interface Trial {
  nPos: number;
  target: number; // index into the positions
  dir: -1 | 1; // direction the central triangle points
  distractors: boolean;
  exposure: number;
  level: number;
  onset: number;
  maskAt: number;
  posTapT: number;
  pickedPos: number;
  dirPicked: number; // 0 = none
  rt: number | null;
}

const ANSWER_MS = 5000; // time to pick the position after the mask
const DIR_MS = 3000; // time to pick the direction after the position
const REVEAL_MS = 500;
const DISC_R = 16;
const TRI = 36; // size of the central arrow

function create(env: GameEnv, cfg: GameConfig): GameInstance {
  const { width: w, height: h, rng, fx } = env;
  const stair = staircaseFor(cfg.mode, cfg.startLevel);
  const trials: TrialRecord[] = [];
  const effects = new Effects();

  const cx = w / 2;
  const cy = Math.round(h * 0.42);
  const btnH = Math.max(64, Math.min(84, h * 0.12));
  const btnGap = 16;
  const btnW = (w - 3 * btnGap) / 2;
  const btnY = h - btnH - 24;
  const btnRects = [
    { x: btnGap, y: btnY, w: btnW, h: btnH, dir: -1 as const },
    { x: btnGap * 2 + btnW, y: btnY, w: btnW, h: btnH, dir: 1 as const },
  ];

  let phase: Phase = 'fix';
  let tr: Trial | null = null;
  let stimAt = -1;
  let phaseT = 0; // time the current phase started
  let now = 0;
  let falseTaps = 0;
  let hits = 0;

  const remaining = () => (cfg.maxTrials == null ? Infinity : cfg.maxTrials - trials.length);

  /** Distance of the ring of positions from the centre. */
  const ringRadius = (k: number): number => {
    const want = lerp(0.38, 0.46, k) * Math.min(w, h);
    const limit = Math.min(cx - DISC_R - 8, cy - DISC_R - 8, btnY - 16 - DISC_R - cy);
    return Math.min(want, limit);
  };
  let R = ringRadius(0);

  const posXY = (i: number, nPos: number): [number, number] => {
    const a = (i / nPos) * Math.PI * 2; // 0 = right, clockwise on screen
    return [cx + Math.cos(a) * R, cy + Math.sin(a) * R];
  };

  function scheduleFix(t: number): void {
    phase = 'fix';
    stimAt = t + randRange(rng, 700, 1500);
  }

  function startStim(t: number): void {
    const k = stair.k;
    const tut = cfg.mode === 'tutorial';
    const nPos = tut || stair.level < 3 ? 4 : 8;
    R = ringRadius(k);
    tr = {
      nPos,
      target: Math.floor(rng() * nPos),
      dir: rng() < 0.5 ? -1 : 1,
      distractors: !tut && stair.level >= 5,
      exposure: tut ? 1200 : 900 * Math.pow(110 / 900, k),
      level: stair.level,
      onset: t,
      maskAt: 0,
      posTapT: 0,
      pickedPos: -1,
      dirPicked: 0,
      rt: null,
    };
    phase = 'stim';
    phaseT = t;
  }

  function finish(t: number, correct: boolean, dirPicked = 0): void {
    if (!tr) return;
    tr.dirPicked = dirPicked;
    trials.push({ rtMs: tr.rt, correct, level: tr.level });
    stair.record(correct);
    if (correct) {
      hits++;
      fx.hit();
    } else fx.miss();
    phase = 'reveal';
    phaseT = t;
  }

  function triangle(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, dir: number): void {
    // A full arrow (head + shaft) reads as a direction much faster than a bare triangle.
    const s = size / 2;
    const shaft = s * 0.36;
    ctx.beginPath();
    ctx.moveTo(x + dir * s, y); // tip
    ctx.lineTo(x, y - s * 0.95);
    ctx.lineTo(x, y - shaft);
    ctx.lineTo(x - dir * s, y - shaft);
    ctx.lineTo(x - dir * s, y + shaft);
    ctx.lineTo(x, y + shaft);
    ctx.lineTo(x, y + s * 0.95);
    ctx.closePath();
    ctx.fill();
  }

  function disc(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, glow: boolean): void {
    ctx.save();
    if (glow) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, DISC_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function ringAt(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, width: number, rad = DISC_R + 6): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.stroke();
  }

  function dirButton(ctx: CanvasRenderingContext2D, b: (typeof btnRects)[number], active: boolean): void {
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.4;
    ctx.fillStyle = theme.panel;
    ctx.strokeStyle = theme.accent2;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(b.x, b.y, b.w, b.h, 16);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.text;
    triangle(ctx, b.x + b.w / 2, b.y + b.h / 2, Math.min(40, b.h * 0.5), b.dir);
    ctx.restore();
  }

  return {
    pointerDown(x, y, t) {
      const trl = tr;
      if (phase === 'pos' && trl) {
        let best = -1;
        let bestD = Infinity;
        for (let i = 0; i < trl.nPos; i++) {
          const [px, py] = posXY(i, trl.nPos);
          const d = Math.hypot(x - px, y - py);
          if (d <= Math.max(hitRadius(DISC_R), 36) && d < bestD) {
            best = i;
            bestD = d;
          }
        }
        if (best >= 0 && t - trl.onset >= ANTICIPATION_MS) {
          trl.pickedPos = best;
          trl.rt = t - trl.onset;
          trl.posTapT = t;
          phase = 'dir';
          phaseT = t;
          return;
        }
      } else if (phase === 'dir' && trl) {
        for (const b of btnRects) {
          if (x >= b.x - 6 && x <= b.x + b.w + 6 && y >= b.y - 6 && y <= b.y + b.h + 6) {
            finish(t, trl.pickedPos === trl.target && b.dir === trl.dir, b.dir);
            return;
          }
        }
      } else if (phase === 'reveal') {
        return; // answers are in; ignore taps while the truth is shown
      }
      falseTaps++;
      fx.miss();
      effects.cross(x, y, t);
    },

    update(t) {
      now = t;
      if (stimAt < 0) scheduleFix(t + 0);
      const trl = tr;
      if (phase === 'fix' && t >= stimAt && remaining() > 0) startStim(t);
      else if (phase === 'stim' && trl && t - trl.onset >= trl.exposure) {
        trl.maskAt = t;
        phase = 'pos';
        phaseT = t;
      } else if (phase === 'pos' && trl && t - trl.maskAt >= ANSWER_MS) {
        finish(t, false);
      } else if (phase === 'dir' && trl && t - trl.posTapT >= DIR_MS) {
        finish(t, false);
      } else if (phase === 'reveal' && t - phaseT >= REVEAL_MS) {
        tr = null;
        scheduleFix(t);
      }
    },

    render(ctx) {
      const trl = tr;
      // fixation mark: small plus, centre
      if (phase === 'fix' || !trl) {
        ctx.strokeStyle = theme.dim;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy);
        ctx.lineTo(cx + 9, cy);
        ctx.moveTo(cx, cy - 9);
        ctx.lineTo(cx, cy + 9);
        ctx.stroke();
      } else if (phase === 'stim') {
        for (let i = 0; i < trl.nPos; i++) {
          const [px, py] = posXY(i, trl.nPos);
          if (i === trl.target) disc(ctx, px, py, theme.go, true);
          else if (trl.distractors) disc(ctx, px, py, '#6b7787', false);
        }
        ctx.fillStyle = theme.text;
        triangle(ctx, cx, cy, TRI, trl.dir);
      } else {
        // mask / answer / reveal: neutral placeholder rings everywhere
        for (let i = 0; i < trl.nPos; i++) {
          const [px, py] = posXY(i, trl.nPos);
          ringAt(ctx, px, py, '#3a495c', 3, DISC_R + 4);
        }
        if (phase === 'reveal') {
          const [tx, ty] = posXY(trl.target, trl.nPos);
          disc(ctx, tx, ty, theme.go, true);
          ringAt(ctx, tx, ty, theme.go, 4);
          if (trl.pickedPos >= 0 && trl.pickedPos !== trl.target) {
            const [px, py] = posXY(trl.pickedPos, trl.nPos);
            ringAt(ctx, px, py, theme.stop, 4);
          }
          ctx.fillStyle = trl.dirPicked === 0 ? theme.text : trl.dirPicked === trl.dir ? theme.go : theme.stop;
          triangle(ctx, cx, cy, TRI, trl.dir);
        } else {
          if (phase === 'dir' && trl.pickedPos >= 0) {
            const [px, py] = posXY(trl.pickedPos, trl.nPos);
            ringAt(ctx, px, py, theme.accent2, 4);
          }
          ctx.fillStyle = theme.dim;
          ctx.font = `700 30px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('?', cx, cy + 1);
        }
      }
      if (trl && (phase === 'dir' || phase === 'reveal')) for (const b of btnRects) dirButton(ctx, b, phase === 'dir');
      effects.render(ctx, now);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials && phase !== 'reveal',
    result: () => buildResult('sideFlash', trials, falseTaps),
  };
}

export const sideFlash: GameDef = {
  id: 'sideFlash',
  nameKey: 'game.sideFlash.name',
  tutorialKeys: ['game.sideFlash.tut1', 'game.sideFlash.tut2', 'game.sideFlash.tut3'],
  create,
};
