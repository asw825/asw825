import './screens.css';
import { t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';
import { fx } from '../ui/feedback';

type PhaseId = 'blink' | 'pursuit' | 'saccade' | 'near' | 'rest';
interface Phase {
  id: PhaseId;
  seconds: number;
}

/** DESIGN.md §3: 5 + 20 + 20 + 15 + 10 = 70 s. */
const PHASES: readonly Phase[] = [
  { id: 'blink', seconds: 5 },
  { id: 'pursuit', seconds: 20 },
  { id: 'saccade', seconds: 20 },
  { id: 'near', seconds: 15 },
  { id: 'rest', seconds: 10 },
];
const TOTAL = PHASES.reduce((a, p) => a + p.seconds, 0);

/** Positions as fractions of the available half-width/height, one jump per second. */
const SACCADES: readonly (readonly [number, number])[] = [
  [-1, 0], [1, 0], [-1, 0], [1, 0], [-1, 0], [1, 0],
  [0, -1], [0, 1], [0, -1], [0, 1], [0, -1], [0, 1],
  [-1, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 1], [1, -1], [-1, 1],
];

/** Boundaries (s) of the near / far alternation inside the 15 s phase. */
const NEAR_FAR_EDGES = [4, 8, 12];

const MARGIN = 30;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Eye warm-up, about 70 seconds, no touch input. Skip is offered only when skippable. */
export function warmup(root: HTMLElement, opts: { skippable: boolean }): Promise<void> {
  return new Promise<void>((resolve) => {
    const eyebrow = h('p', { class: 'eyebrow' });
    const instr = h('p', { class: 'wu-instr', 'aria-live': 'polite' });
    const dot = h('div', { class: 'wu-dot', hidden: true });
    const lid = h('div', { class: 'wu-lid' });
    const eyeN = h('div', { class: 'wu-eye-n' });
    const eye = h('div', { class: 'wu-eye', hidden: true }, lid, eyeN);
    const count = h('div', { class: 'wu-count', hidden: true });
    const stage = h('div', { class: 'wu-stage' }, dot, eye, count);
    const barFill = h('div', { class: 'bar-fill', style: { width: '0%' } });

    mount(
      root,
      screen(
        [
          h('div', { class: 'wu-head' }, eyebrow, instr, h('p', { class: 'small', style: { margin: 0 } }, t('wu.purpose'))),
          stage,
          h('div', { class: 'wu-foot' }, h('div', { class: 'bar' }, barFill)),
        ],
        opts.skippable ? [button(t('common.skip'), () => end(), 'ghost')] : [],
      ),
    );

    let raf = 0;
    let last = 0;
    let elapsed = 0; // seconds of warm-up actually shown; pauses while the tab is hidden
    let phaseIdx = -1;
    let nearFarIdx = -1;
    let finished = false;

    function end() {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      resolve();
    }

    const setPhase = (i: number) => {
      phaseIdx = i;
      const p = PHASES[i];
      nearFarIdx = -1;
      eyebrow.textContent = `${i + 1}/${PHASES.length} · ${t(`wu.name.${p.id}`)}`;
      instr.textContent = t(`wu.p.${p.id}`);
      eye.hidden = p.id !== 'blink';
      dot.hidden = p.id === 'blink' || p.id === 'rest';
      count.hidden = p.id !== 'rest';
      dot.classList.remove('is-faded');
    };

    const place = (x: number, y: number) => {
      dot.style.transform = `translate(${x}px, ${y}px)`;
    };

    const frame = (ts: number) => {
      if (finished) return;
      const dt = Math.min(0.1, Math.max(0, (ts - last) / 1000));
      last = ts;
      elapsed += dt;
      if (elapsed >= TOTAL) return end();

      let start = 0;
      let i = 0;
      while (i < PHASES.length - 1 && elapsed >= start + PHASES[i].seconds) start += PHASES[i++].seconds;
      if (i !== phaseIdx) setPhase(i);
      const local = elapsed - start;
      const id = PHASES[i].id;

      const w = stage.clientWidth;
      const hgt = stage.clientHeight;
      const cx = w / 2;
      const cy = hgt / 2;
      const ax = Math.max(0, w / 2 - MARGIN);
      const ay = Math.max(0, hgt / 2 - MARGIN);

      if (id === 'blink') {
        // One slow blink per second: the lid closes and reopens smoothly, nothing flashes.
        const n = Math.min(5, Math.floor(local) + 1);
        const p = clamp((local % 1) / 0.7, 0, 1);
        lid.style.transform = `scaleY(${1 - 0.85 * Math.sin(Math.PI * p)})`;
        eyeN.textContent = `${n} / 5`;
      } else if (id === 'pursuit') {
        const tt = local * 2 * Math.PI;
        if (local < 7) place(cx + ax * Math.sin(tt / 3.5), cy);
        else if (local < 14) place(cx, cy + ay * Math.sin((tt - 7 * 2 * Math.PI) / 3.5));
        else {
          const u = ((local - 14) / 6) * 2 * Math.PI;
          place(cx + ax * Math.sin(u), cy + ay * 0.8 * Math.sin(2 * u));
        }
      } else if (id === 'saccade') {
        const [fx_, fy_] = SACCADES[Math.min(SACCADES.length - 1, Math.floor(local))];
        place(cx + fx_ * ax, cy + fy_ * ay);
      } else if (id === 'near') {
        place(cx, cy);
        const idx = NEAR_FAR_EDGES.filter((e) => local >= e).length;
        if (idx !== nearFarIdx) {
          if (nearFarIdx >= 0) fx.tick();
          nearFarIdx = idx;
          const far = idx % 2 === 1;
          instr.textContent = t(far ? 'wu.p.far' : 'wu.p.near');
          dot.classList.toggle('is-faded', far);
        }
      } else {
        const secs = Math.max(1, Math.ceil(PHASES[i].seconds - local));
        if (count.textContent !== String(secs)) count.textContent = String(secs);
      }
      barFill.style.width = `${(elapsed / TOTAL) * 100}%`;
      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame((ts) => {
      last = ts;
      frame(ts);
    });
  });
}
