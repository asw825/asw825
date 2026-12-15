import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import { state } from '../core/storage';
import { ANTICIPATION_MS, clamp, lerp, pick } from '../core/timing';
import { t } from '../i18n';
import { FONT, theme } from '../ui/theme';
import { cheer, speak } from '../ui/voice';
import { Effects, hitRadius } from './draw';
import type { GameConfig, GameDef, GameEnv, GameInstance, TrialRecord } from './types';

/** When false the combination's name line is left out and only the in/out-fight tag shows. */
const SHOW_FIGHTER_NAMES = true;

/*
 * Codes: 1 jab, 2 cross, 3 lead hook, 4 rear hook, 5 lead uppercut, 6 rear uppercut, B = to the body,
 * DK duck, WV-L / WV-R weave (swipe toward the side the swing comes from), SL-L / SL-R slip (swipe that way),
 * SW sway, PR parry.
 */
type Tag = 'in' | 'out';
interface Recipe {
  /** i18n suffix of the fighter's name (box.f.<fighter>); absent for the unnamed basics. */
  fighter?: string;
  tag: Tag;
  seq: string[];
}

const NAMED: Recipe[] = [
  { fighter: 'tyson', tag: 'in', seq: ['SL-R', '4B', '6'] },
  { fighter: 'frazier', tag: 'in', seq: ['WV-L', 'WV-R', '3'] },
  { fighter: 'chavez', tag: 'in', seq: ['1', '3B', '3'] },
  { fighter: 'canelo', tag: 'in', seq: ['SL-L', '3B', '2'] },
  { fighter: 'ali', tag: 'out', seq: ['1', '1', '2'] },
  { fighter: 'mayweather', tag: 'out', seq: ['SW', '2'] },
  { fighter: 'leonard', tag: 'out', seq: ['1', '2', '3', '2'] },
  { fighter: 'inoue', tag: 'out', seq: ['1', '2', '3B'] },
];

const BASICS: Recipe[] = [
  { tag: 'out', seq: ['1'] },
  { tag: 'out', seq: ['2'] },
  { tag: 'out', seq: ['1', '2'] },
  { tag: 'out', seq: ['1', '1', '2'] },
  { tag: 'in', seq: ['1', '2', '3'] },
  { tag: 'in', seq: ['1', '2', 'DK'] },
  { tag: 'out', seq: ['1', '2', '3', '2'] },
  { tag: 'out', seq: ['PR', '2'] },
  { tag: 'out', seq: ['1', '2', 'SW', '2'] },
];

const PUNCHES = ['1', '2', '3', '4', '5', '6', '1B', '2B', '3B', '4B'];
const DEFENCES = ['DK', 'WV-L', 'WV-R', 'SL-L', 'SL-R', 'SW', 'PR'];
const FEINT_LIFE = 450;
const SWIPE_MIN = 28;

/** The word the coach calls for a code (voice.box.<word>); a feint is never called. */
function callKey(code: string): string | null {
  if (code.startsWith('F:')) return null;
  if (code === 'DK') return 'voice.box.duck';
  if (code.startsWith('WV')) return 'voice.box.weave';
  if (code.startsWith('SL')) return 'voice.box.slip';
  if (code === 'SW') return 'voice.box.sway';
  if (code === 'PR') return 'voice.box.parry';
  const n = code[0];
  if (code.endsWith('B')) return n === '3' || n === '4' ? 'voice.box.bodyHook' : 'voice.box.body';
  if (n === '1') return 'voice.box.one';
  if (n === '2') return 'voice.box.two';
  return n === '3' || n === '4' ? 'voice.box.hook' : 'voice.box.upper';
}

type Dir = 'up' | 'down' | 'left' | 'right';
type Kind = 'punch' | 'duck' | 'weave' | 'slip' | 'sway' | 'parry' | 'feint';

interface Combo {
  tag: Tag;
  nameKey: string | null;
  seq: string[];
  idx: number;
  marks: boolean[];
  over: boolean;
}

interface Cue {
  kind: Kind;
  punch: number;
  body: boolean;
  /** Which side the swing / mitt belongs to: -1 left, 1 right (logical, right-handed layout). */
  side: -1 | 1;
  x: number;
  y: number;
  r: number;
  onset: number;
  life: number;
  level: number;
  dir: Dir | null;
  hint: boolean;
  /** true when the answer is a tap (punch, parry) */
  tap: boolean;
}

interface Down {
  x: number;
  y: number;
  t: number;
  cue: Cue | null;
  done: boolean;
}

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
  const bannerH = 54;
  const bannerY = h - bannerH - 6;
  const ph = bannerY - 10 - top;
  const headY = top + 0.2 * ph;

  let combo: Combo | null = null;
  let cue: Cue | null = null;
  let down: Down | null = null;
  let nextAt = -1;
  let now = 0;
  let hits = 0;
  let falseTaps = 0;
  let lastKey = '';
  let cleanCombos = 0;

  // ---- combinations -------------------------------------------------------------------------

  const isShort = (c: string): boolean => /^[3-6]/.test(c) || c.endsWith('B') || c === 'DK' || c.startsWith('WV');

  function generate(): Recipe {
    const len = rng() < 0.5 ? 2 : 3;
    const seq: string[] = [pick(rng, ['1', '2', '3', '1', '2'])];
    while (seq.length < len) seq.push(pick(rng, PUNCHES));
    if (rng() < 0.4) seq[1 + Math.floor(rng() * (len - 1))] = pick(rng, DEFENCES);
    const shortN = seq.filter(isShort).length;
    return { tag: shortN * 2 >= seq.length ? 'in' : 'out', seq };
  }

  function chooseRecipe(): Recipe {
    const L = stair.level;
    for (let tries = 0; tries < 6; tries++) {
      let r: Recipe;
      if (L < 3) r = pick(rng, BASICS.slice(0, 3));
      else if (L < 6) r = rng() < 0.5 ? pick(rng, BASICS.filter((b) => b.seq.length >= 2 && b.seq.length <= 3)) : generate();
      else r = pick(rng, [...NAMED, ...BASICS.filter((b) => b.seq.length === 4)]);
      if (r.seq.join() !== lastKey) {
        lastKey = r.seq.join();
        return r;
      }
    }
    return BASICS[2];
  }

  function newCombo(): Combo {
    const r = chooseRecipe();
    const seq = r.seq.slice();
    // Feints: level 7+, at most one per combination, never first.
    const L = stair.level;
    if (L >= 7 && rng() < (L >= 9 ? 0.4 : 0.2)) {
      const at = 1 + Math.floor(rng() * seq.length);
      seq.splice(at, 0, 'F:' + pick(rng, ['1', '2', '3', '4', '1B', '2B']));
    }
    return { tag: r.tag, nameKey: r.fighter ? `box.f.${r.fighter}` : null, seq, idx: 0, marks: [], over: false };
  }

  // ---- cues ---------------------------------------------------------------------------------

  function punchPos(n: number, body: boolean): { x: number; y: number } {
    const s = n % 2 === 1 ? -1 : 1; // odd = lead (left), even = rear (right)
    if (body) {
      return n <= 2 ? { x: cx + s * 0.2 * w, y: top + 0.6 * ph } : { x: cx + s * 0.3 * w, y: top + 0.58 * ph };
    }
    if (n <= 2) return { x: cx + s * 0.23 * w, y: top + 0.2 * ph };
    if (n <= 4) return { x: cx + s * 0.31 * w, y: top + 0.4 * ph };
    return { x: cx + s * 0.22 * w, y: top + 0.76 * ph };
  }

  function makeCue(spec: string, t0: number): Cue {
    const k = stair.k;
    const r = lerp(52, 38, k) * sc;
    const base = {
      punch: 0, body: false, side: 1 as -1 | 1, x: cx, y: headY, r, onset: t0,
      life: lerp(1500, 520, k), level: stair.level, dir: null as Dir | null, hint: stair.level < 6, tap: false,
    };
    const feint = spec.startsWith('F:');
    const code = feint ? spec.slice(2) : spec;
    const m = /^([1-6])(B?)$/.exec(code);
    if (m) {
      const n = Number(m[1]);
      const body = m[2] === 'B';
      const p = punchPos(n, body);
      return { ...base, kind: feint ? 'feint' : 'punch', punch: n, body, x: p.x, y: p.y, tap: !feint, life: feint ? FEINT_LIFE : base.life };
    }
    const side: -1 | 1 = rng() < 0.5 ? -1 : 1;
    switch (code) {
      case 'DK':
        return { ...base, kind: 'duck', side, dir: 'down' };
      case 'WV-L':
        return { ...base, kind: 'weave', side: -1, dir: 'left' };
      case 'WV-R':
        return { ...base, kind: 'weave', side: 1, dir: 'right' };
      case 'SL-L':
        return { ...base, kind: 'slip', side: 1, dir: 'left' };
      case 'SL-R':
        return { ...base, kind: 'slip', side: -1, dir: 'right' };
      case 'SW':
        return { ...base, kind: 'sway', dir: 'up' };
      default: // PR
        return { ...base, kind: 'parry', side, x: cx + side * 0.17 * w, y: headY + 0.1 * ph, tap: true };
    }
  }

  function spawnCue(t0: number): void {
    if (!combo) return;
    cue = makeCue(combo.seq[combo.idx], t0);
  }

  function endCue(t0: number, rt: number | null, correct: boolean): void {
    const c = cue;
    if (!c || !combo) return;
    trials.push({ rtMs: rt, correct, level: c.level });
    stair.record(correct);
    if (correct) hits++;
    cue = null;
    combo.marks.push(correct);
    combo.idx++;
    const k = stair.k;
    if (!correct || combo.idx >= combo.seq.length) {
      combo.over = true;
      // A word of encouragement after every second clean combination.
      if (correct && combo.seq.length > 1 && ++cleanCombos % 2 === 0) cheer();
      nextAt = t0 + lerp(1100, 600, k);
    } else nextAt = t0 + lerp(260, 120, k);
  }

  const cueCentre = (c: Cue): { x: number; y: number } => {
    const p = clamp((now - c.onset) / c.life, 0, 1);
    const half = w / 2 + c.r;
    switch (c.kind) {
      case 'duck':
        return { x: lerp(cx + c.side * half, cx - c.side * half, p), y: headY + 0.02 * ph };
      case 'weave':
        return { x: lerp(cx + c.side * half, cx + c.side * 0.04 * w, 1 - (1 - p) * (1 - p)), y: headY + 0.02 * ph - 0.07 * ph * Math.sin(Math.PI * p) };
      case 'slip':
        return { x: cx + c.side * 0.2 * w, y: headY + 0.05 * ph };
      case 'sway':
        return { x: cx, y: headY + 0.04 * ph };
      default:
        return { x: c.x, y: c.y };
    }
  };

  const hitsMitt = (c: Cue, x: number, y: number): boolean => Math.hypot(x - c.x, y - c.y) <= hitRadius(c.r);

  // ---- input --------------------------------------------------------------------------------

  const wrongTap = (x: number, y: number, t0: number): void => {
    falseTaps++;
    fx.miss();
    effects.cross(X(x), y, t0);
  };

  return {
    pointerDown(px, y, t0) {
      const x = X(px);
      const c = cue;
      const d: Down = { x, y, t: t0, cue: c, done: false };
      down = d;
      if (!c) return;
      if (c.kind === 'feint') {
        if (hitsMitt(c, x, y)) {
          d.done = true;
          falseTaps++;
          fx.miss();
          effects.cross(X(c.x), c.y, t0, c.r * 0.6);
          endCue(t0, t0 - c.onset, false);
        }
        return;
      }
      if (!c.tap) return; // swipe cue: judged when the finger lifts
      d.done = true;
      if (hitsMitt(c, x, y)) {
        const rt = t0 - c.onset;
        if (rt >= ANTICIPATION_MS) {
          fx.hit();
          effects.burst(X(c.x), c.y, t0, c.r);
          endCue(t0, rt, true);
          return;
        }
      }
      wrongTap(x, y, t0);
    },

    pointerUp(px, y, t0) {
      const d = down;
      down = null;
      if (!d || d.done) return;
      const x = X(px);
      const dx = x - d.x;
      const dy = y - d.y;
      const c = d.cue;
      if (Math.hypot(dx, dy) < SWIPE_MIN) {
        wrongTap(d.x, d.y, t0);
        return;
      }
      if (!c || c !== cue || c.tap || c.kind === 'feint') return; // a swipe answers nothing here
      if (d.t < c.onset + ANTICIPATION_MS) {
        wrongTap(d.x, d.y, t0);
        return;
      }
      if (d.t >= c.onset + c.life) return;
      const dir: Dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
      const rt = d.t - c.onset;
      const p = cueCentre(c);
      if (dir === c.dir) {
        fx.hit();
        effects.burst(X(p.x), p.y, t0, c.r * 0.9);
        endCue(t0, rt, true);
      } else {
        fx.miss();
        effects.cross(X(p.x), p.y, t0, c.r * 0.5);
        endCue(t0, rt, false);
      }
    },

    update(t0) {
      now = t0;
      if (nextAt < 0) nextAt = t0 + 700;
      const c = cue;
      if (c && t0 - c.onset >= c.life) {
        const d = down;
        const holding = d && !d.done && d.cue === c && d.t < c.onset + c.life && t0 < c.onset + c.life + 700;
        if (!holding) {
          const p = cueCentre(c);
          if (c.kind === 'feint') endCue(t0, null, true);
          else {
            fx.miss();
            effects.ring(X(p.x), p.y, t0, c.r, theme.stop);
            endCue(t0, null, false);
          }
        }
      }
      if (!cue && t0 >= nextAt && (cfg.maxTrials == null || trials.length < cfg.maxTrials)) {
        if (!combo || combo.over) {
          // The coach calls the combination (spoken and shown in the banner), then holds the mitts up.
          combo = newCombo();
          speak(combo.seq.map(callKey).filter((k): k is string => k != null).map((k) => t(k)).join(', '), true);
          nextAt = t0 + lerp(750, 400, stair.k);
          return;
        }
        spawnCue(t0);
      }
    },

    render(ctx) {
      const labels: { x: number; y: number; text: string; size: number; color: string }[] = [];
      ctx.save();
      if (mir) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      drawCoach(ctx);
      if (cue) drawCue(ctx, cue, labels);
      ctx.restore();
      for (const l of labels) {
        ctx.save();
        ctx.font = `800 ${Math.round(l.size)}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = l.color;
        ctx.fillText(l.text, X(l.x), l.y + 1);
        ctx.restore();
      }
      effects.render(ctx, now);
      drawBanner(ctx);
    },

    hudText: () => String(hits),
    finished: () => cfg.maxTrials != null && trials.length >= cfg.maxTrials,
    result: () => buildResult('padWork', trials, falseTaps),
  };

  // ---- drawing ------------------------------------------------------------------------------

  function drawCoach(ctx: CanvasRenderingContext2D): void {
    const hr = 32 * sc;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#10171f';
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 0.1 * w, headY + hr * 0.8);
    ctx.lineTo(cx + 0.1 * w, headY + hr * 0.8);
    ctx.lineTo(cx + 0.46 * w, top + 0.36 * ph);
    ctx.lineTo(cx + 0.4 * w, bannerY - 8);
    ctx.lineTo(cx - 0.4 * w, bannerY - 8);
    ctx.lineTo(cx - 0.46 * w, top + 0.36 * ph);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#131c26';
    ctx.beginPath();
    ctx.arc(cx, headY, hr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // arm to the lit mitt
    if (cue && (cue.kind === 'punch' || cue.kind === 'feint' || cue.kind === 'parry')) {
      const s = cue.x < cx ? -1 : 1;
      ctx.strokeStyle = '#141d27';
      ctx.lineWidth = 16 * sc;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.4 * w, top + 0.42 * ph);
      ctx.lineTo(cue.x, cue.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: Dir, len: number): void {
    const dx = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
    const dy = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
    const x1 = x + (dx * len) / 2;
    const y1 = y + (dy * len) / 2;
    const x0 = x - (dx * len) / 2;
    const y0 = y - (dy * len) / 2;
    const hd = 20 * sc;
    ctx.save();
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

  /** A focus mitt as an ellipse. face: 'front' round, 'in' edge-on (face toward the middle), 'down' face down. */
  function drawMitt(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rx: number,
    ry: number,
    style: 'lime' | 'swipe' | 'feint',
    face: 'front' | 'in' | 'down',
    inward: number,
  ): void {
    ctx.save();
    ctx.fillStyle = style === 'lime' ? theme.go : style === 'swipe' ? '#2a4f6e' : '#4a2029';
    ctx.strokeStyle = style === 'swipe' ? theme.accent2 : style === 'feint' ? theme.stop : theme.go;
    ctx.lineWidth = 3;
    if (style === 'lime') {
      ctx.shadowColor = theme.go;
      ctx.shadowBlur = 14;
    }
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (style !== 'lime') ctx.stroke();
    ctx.strokeStyle = style === 'lime' ? 'rgba(11,15,20,0.4)' : style === 'swipe' ? 'rgba(77,184,255,0.55)' : 'rgba(255,77,94,0.5)';
    ctx.lineCap = 'round';
    if (face === 'front') {
      ctx.lineWidth = Math.max(3, rx * 0.08);
      ctx.beginPath();
      ctx.arc(x, y, rx * 0.8, 0, Math.PI * 2);
      ctx.stroke();
    } else if (face === 'in') {
      ctx.lineWidth = Math.max(3, rx * 0.2);
      ctx.beginPath();
      ctx.moveTo(x + inward * rx * 0.72, y - ry * 0.55);
      ctx.lineTo(x + inward * rx * 0.72, y + ry * 0.55);
      ctx.stroke();
    } else {
      ctx.lineWidth = Math.max(3, ry * 0.2);
      ctx.beginPath();
      ctx.moveTo(x - rx * 0.55, y + ry * 0.7);
      ctx.lineTo(x + rx * 0.55, y + ry * 0.7);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string, dashed: boolean): void {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    if (dashed) ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.ellipse(x, y, rx + 9, ry + 9, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawCue(ctx: CanvasRenderingContext2D, c: Cue, labels: { x: number; y: number; text: string; size: number; color: string }[]): void {
    const age = now - c.onset;
    const p = clamp(age / c.life, 0, 1);
    const pop = 0.8 + 0.2 * clamp(age / 90, 0, 1);
    const r = c.r;
    ctx.save();
    switch (c.kind) {
      case 'punch':
      case 'feint': {
        const n = c.punch;
        const s = n % 2 === 1 ? -1 : 1;
        const hook = n === 3 || n === 4;
        const upper = n === 5 || n === 6;
        const rx = (hook ? 0.46 : upper ? 1.18 : 1) * r * pop;
        const ry = (hook ? 1.08 : upper ? 0.5 : 1) * r * pop;
        const feint = c.kind === 'feint';
        drawMitt(ctx, c.x, c.y, rx, ry, feint ? 'feint' : 'lime', hook ? 'in' : upper ? 'down' : 'front', -s);
        drawRing(ctx, c.x, c.y, rx, ry, feint ? theme.stop : theme.go, feint);
        labels.push({
          x: c.x,
          y: c.y,
          text: `${n}${c.body ? 'B' : ''}`,
          size: (hook ? 0.5 : upper ? 0.56 : 0.78) * r,
          color: feint ? theme.text : theme.bg,
        });
        break;
      }
      case 'parry': {
        const g = lerp(0.55, 1, clamp(p * 1.6, 0, 1));
        drawMitt(ctx, c.x, c.y, r * g, r * g, 'swipe', 'front', 0);
        drawRing(ctx, c.x, c.y, r * g, r * g, theme.go, false);
        break;
      }
      case 'duck': {
        const pos = cueCentre(c);
        const back = c.side;
        ctx.strokeStyle = 'rgba(77,184,255,0.35)';
        ctx.lineWidth = r * 0.7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pos.x + back * r * 2.2, pos.y);
        ctx.lineTo(pos.x + back * r * 0.4, pos.y);
        ctx.stroke();
        drawMitt(ctx, pos.x, pos.y, r * 1.05, r * 1.05, 'swipe', 'front', 0);
        if (c.hint) arrow(ctx, cx, top + 0.56 * ph, 'down', 74 * sc);
        break;
      }
      case 'weave': {
        const pos = cueCentre(c);
        ctx.strokeStyle = 'rgba(77,184,255,0.35)';
        ctx.lineWidth = r * 0.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pos.x + c.side * r * 2.2, pos.y - 0.02 * ph);
        ctx.lineTo(pos.x + c.side * r * 0.4, pos.y);
        ctx.stroke();
        drawMitt(ctx, pos.x, pos.y, r * 0.5, r * 1.1, 'swipe', 'in', -c.side);
        if (c.hint) arrow(ctx, cx, top + 0.56 * ph, c.dir!, 90 * sc);
        break;
      }
      case 'slip': {
        const g = lerp(0.45, 1.35, p * p);
        const pos = cueCentre(c);
        drawMitt(ctx, pos.x, pos.y, r * g, r * g, 'swipe', 'front', 0);
        if (c.hint) arrow(ctx, cx, top + 0.62 * ph, c.dir!, 90 * sc);
        break;
      }
      case 'sway': {
        const g = lerp(0.35, 1.75, p * p);
        const pos = cueCentre(c);
        drawMitt(ctx, pos.x, pos.y, r * g, r * g, 'swipe', 'front', 0);
        if (c.hint) arrow(ctx, cx, top + 0.7 * ph, 'up', 74 * sc);
        break;
      }
    }
    ctx.restore();
  }

  function fit(ctx: CanvasRenderingContext2D, text: string, size: number, weight: number, maxW: number): number {
    let s = size;
    ctx.font = `${weight} ${s}px ${FONT}`;
    while (ctx.measureText(text).width > maxW && s > 9) {
      s -= 0.5;
      ctx.font = `${weight} ${s}px ${FONT}`;
    }
    return s;
  }

  function drawBanner(ctx: CanvasRenderingContext2D): void {
    if (!combo) return;
    ctx.save();
    const avail = w - 24;
    ctx.fillStyle = 'rgba(20,27,36,0.92)';
    ctx.beginPath();
    ctx.roundRect(8, bannerY, w - 16, bannerH, 12);
    ctx.fill();
    ctx.textBaseline = 'middle';
    const row1 = bannerY + 19;
    const tag = t(combo.tag === 'in' ? 'box.pad.in' : 'box.pad.out');
    const name = SHOW_FIGHTER_NAMES && combo.nameKey ? t('box.pad.style', { name: t(combo.nameKey) }) : '';
    ctx.font = `800 11px ${FONT}`;
    const pillW = ctx.measureText(tag).width + 18;
    let nameSize = 13;
    let nameW = 0;
    if (name) {
      nameSize = fit(ctx, name, 13, 600, avail - pillW - 10);
      nameW = ctx.measureText(name).width;
    }
    const total = pillW + (name ? 10 + nameW : 0);
    const x0 = (w - total) / 2;
    ctx.fillStyle = combo.tag === 'in' ? theme.warn : theme.accent2;
    ctx.beginPath();
    ctx.roundRect(x0, row1 - 10, pillW, 20, 10);
    ctx.fill();
    ctx.fillStyle = theme.bg;
    ctx.font = `800 11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(tag, x0 + pillW / 2, row1 + 1);
    if (name) {
      ctx.font = `600 ${nameSize}px ${FONT}`;
      ctx.fillStyle = theme.text;
      ctx.textAlign = 'left';
      ctx.fillText(name, x0 + pillW + 10, row1 + 1);
    }
    // The call, word by word: done (lime), failed (red), current (bright, underlined), still to come (dim).
    const words = combo.seq.map((code, i) => ({ i, key: callKey(code) })).filter((x): x is { i: number; key: string } => x.key != null);
    const sep = '  ·  ';
    const line = words.map((x) => t(x.key)).join(sep);
    const size = fit(ctx, line, 15, 800, avail);
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = 'left';
    const rowY = bannerY + 40;
    let x = (w - ctx.measureText(line).width) / 2;
    words.forEach((wd, j) => {
      const text = t(wd.key);
      const tw = ctx.measureText(text).width;
      const current = wd.i === combo!.idx && !combo!.over;
      ctx.fillStyle = wd.i < combo!.marks.length ? (combo!.marks[wd.i] ? theme.go : theme.stop) : current ? theme.text : theme.dim;
      ctx.fillText(text, x, rowY);
      if (current) ctx.fillRect(x, rowY + size * 0.62, tw, 2);
      x += tw;
      if (j < words.length - 1) {
        ctx.fillStyle = theme.dim;
        ctx.fillText(sep, x, rowY);
        x += ctx.measureText(sep).width;
      }
    });
    ctx.restore();
  }
}

export const padWork: GameDef = {
  id: 'padWork',
  nameKey: 'game.padWork.name',
  tutorialKeys: ['game.padWork.tut1', 'game.padWork.tut2', 'game.padWork.tut3'],
  create,
};
