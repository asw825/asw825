import './screens.css';
import { fmtMs, t } from '../i18n';
import { ANTICIPATION_MS, median } from '../core/timing';
import { button, h, mount, screen } from '../ui/dom';
import { unlockAudio } from '../ui/feedback';

const TRIALS = 10;
const MIN_VALID = 5;
const DELAY_MIN = 900;
const DELAY_MAX = 2500;
/** A tap slower than this is a lapse of attention, not a reaction. */
const LAPSE_MS = 1500;

/**
 * Device baseline: 10 simple taps on a circle that appears after a random delay.
 * Returns the median reaction time in ms (null if it could not be measured).
 * The caller stores it in state.baselineMs.
 */
export function calibration(root: HTMLElement): Promise<number | null> {
  return new Promise<number | null>((resolve) => {
    let dispose: () => void = () => {};

    const intro = () => {
      mount(
        root,
        screen(
          [h('h1', { class: 'title' }, t('cal.title')), h('p', { class: 'lead' }, t('cal.intro'))],
          [
            button(t('common.start'), () => {
              unlockAudio();
              run();
            }),
          ],
        ),
      );
    };

    const showResult = (valid: number[]) => {
      const med = valid.length >= MIN_VALID ? median(valid) : null;
      if (med == null) {
        mount(
          root,
          screen(
            [h('h1', { class: 'title' }, t('cal.title')), h('p', { class: 'lead' }, t('cal.failed'))],
            [button(t('tut.again'), run), button(t('common.skip'), () => resolve(null), 'plain')],
          ),
        );
        return;
      }
      mount(
        root,
        screen(
          [
            h('h1', { class: 'title' }, t('cal.title')),
            h('div', { class: 'card stack' }, h('p', { class: 'lead' }, t('cal.result', { ms: fmtMs(med) }))),
            h('p', { class: 'small' }, t('cal.note')),
          ],
          [button(t('common.continue'), () => resolve(Math.round(med)))],
        ),
      );
    };

    const run = () => {
      const progress = h('span');
      const msg = h('div', { class: 'cal-msg', 'aria-live': 'polite' });
      const circle = h('div', { class: 'cal-circle', hidden: true });
      const stage = h('div', { class: 'cal-stage' }, circle);
      mount(root, h('section', { class: 'screen cal' }, h('div', { class: 'cal-top' }, h('span', null, t('cal.title')), progress), msg, stage));

      const valid: number[] = [];
      let done = 0;
      let phase: 'wait' | 'go' | 'pause' = 'pause';
      let onset: number | null = null;
      let timer = 0;
      let raf = 0;
      let alive = true;

      const setMsg = (text: string, warn = false) => {
        msg.textContent = text;
        msg.classList.toggle('is-warn', warn);
      };
      const setProgress = () => {
        progress.textContent = t('cal.progress', { n: Math.min(done + 1, TRIALS), total: TRIALS });
      };

      const startTrial = () => {
        if (!alive) return;
        phase = 'wait';
        onset = null;
        circle.hidden = true;
        setProgress();
        setMsg(t('cal.wait'));
        const delay = DELAY_MIN + Math.random() * (DELAY_MAX - DELAY_MIN);
        timer = window.setTimeout(() => {
          circle.hidden = false;
          phase = 'go';
          // The circle is on screen from the next frame; time from there.
          raf = requestAnimationFrame(() => {
            onset = performance.now();
          });
        }, delay);
      };

      const early = () => {
        clearTimeout(timer);
        cancelAnimationFrame(raf);
        circle.hidden = true;
        phase = 'pause';
        setMsg(t('cal.early'), true);
        timer = window.setTimeout(startTrial, 1100);
      };

      const finish = () => {
        dispose();
        showResult(valid);
      };

      const onDown = (e: PointerEvent) => {
        e.preventDefault();
        if (phase === 'pause') return;
        if (phase === 'wait' || onset == null) return early();
        const nowTs = performance.now();
        const evTs = Math.abs(e.timeStamp - nowTs) < 1000 ? e.timeStamp : nowTs;
        const rt = evTs - onset;
        if (rt < ANTICIPATION_MS) return early();
        circle.hidden = true;
        phase = 'pause';
        if (rt <= LAPSE_MS) valid.push(rt);
        done++;
        if (done >= TRIALS) return finish();
        setMsg(fmtMs(rt));
        timer = window.setTimeout(startTrial, 500);
      };

      stage.addEventListener('pointerdown', onDown);
      dispose = () => {
        alive = false;
        clearTimeout(timer);
        cancelAnimationFrame(raf);
        stage.removeEventListener('pointerdown', onDown);
      };
      startTrial();
    };

    intro();
  });
}
