import './screens.css';
import type { GameId, GameResult } from '../games/types';
import { fmtMs, fmtNum, fmtPct, t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

export interface TrainSummary {
  results: GameResult[];
  /** Best median reaction time per game before this session (null if none). */
  previousBest: Record<GameId, number | null>;
}

const REST_SECONDS = 20;

function stat(label: string, value: string): HTMLElement {
  return h('div', null, h('div', { class: 'stat-v' }, value), h('div', { class: 'stat-l' }, label));
}

const DASH = '–';
const fin = (n: number | null | undefined): n is number => n != null && Number.isFinite(n);

function vsBest(r: GameResult, prev: number | null | undefined): HTMLElement | null {
  const now = r.medianRtMs;
  if (r.trials.length === 0) return null;
  if (prev == null) return h('div', { class: 'pb up' }, t('res.first'));
  if (now == null) return null;
  const diff = Math.round(now) - Math.round(prev);
  if (diff < 0) return h('div', { class: 'pb up' }, t('res.newBest', { ms: fmtMs(-diff) }));
  if (diff === 0) return h('div', { class: 'pb' }, t('res.sameBest'));
  return h('div', { class: 'pb' }, t('res.offBest', { best: fmtMs(prev), diff: fmtMs(diff) }));
}

/** After a training session (3 games) or a practice round (1 game): per-game stats, change vs personal best, then a rest reminder. */
export function results(root: HTMLElement, summary: TrainSummary): Promise<void> {
  return new Promise<void>((resolve) => {
    let timer = 0;

    const single = summary.results.length === 1;
    const cards = summary.results.map((r) => {
      const empty = r.trials.length === 0;
      return h(
        'div',
        { class: 'card game-card' },
        h('h2', null, t(`game.${r.gameId}.name`)),
        h(
          'div',
          { class: 'stat-grid' },
          stat(t('res.hits'), empty || !fin(r.hits) ? DASH : fmtNum(r.hits)),
          stat(t('res.rt'), empty || !fin(r.medianRtMs) ? DASH : fmtMs(r.medianRtMs)),
          stat(t('res.acc'), empty || !fin(r.accuracy) ? DASH : fmtPct(r.accuracy)),
          stat(t('res.level'), empty || !fin(r.levelReached) ? DASH : fmtNum(r.levelReached, 1)),
        ),
        vsBest(r, summary.previousBest[r.gameId]),
      );
    });

    const timerBox = h('div');
    const startBtn = button(t('res.restStart'), () => startTimer(), 'ghost');
    const startTimer = () => {
      let left = REST_SECONDS;
      const num = h('div', { class: 'timer-num', 'aria-live': 'off' }, String(left));
      timerBox.replaceChildren(num);
      timer = window.setInterval(() => {
        left--;
        if (left <= 0) {
          clearInterval(timer);
          timerBox.replaceChildren(h('p', { class: 'lead', style: { textAlign: 'center' } }, t('res.restDone')));
        } else num.textContent = String(left);
      }, 1000);
    };
    const restCard = h('div', { class: 'card stack' }, h('h2', null, t('res.restTitle')), h('p', { class: 'sub' }, t('res.restBody')), timerBox, startBtn);
    // Hide the start button once the countdown has begun.
    startBtn.addEventListener('click', () => startBtn.remove());

    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t(single ? 'res.titlePractice' : 'res.title')),
          ...cards,
          single ? h('p', { class: 'small', style: { margin: 0 } }, t('res.practiceNote')) : null,
          restCard,
        ],
        [
          button(t('common.done'), () => {
            clearInterval(timer);
            resolve();
          }),
        ],
      ),
    );
  });
}
