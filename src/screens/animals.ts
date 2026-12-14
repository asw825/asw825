import './screens.css';
import '../i18n/animals';
import { state } from '../core/storage';
import { fmtNum, t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

interface Row {
  key: string;
  /** Reaction time in ms (the upper end when a range is given). */
  ms: number;
  /** Lower end, when the published figure is a range. */
  from?: number;
  approx: boolean;
  kind?: 'human' | 'you';
}

/**
 * Stimulus-to-movement times, fast → slow. Only figures that could be checked are listed;
 * each row says what the stimulus and the response were, because they differ.
 */
const ANIMALS: readonly Row[] = [
  { key: 'roach', ms: 58, from: 11, approx: true },
  { key: 'krat', ms: 61, approx: true },
  { key: 'monkey', ms: 75, approx: true },
  { key: 'sprinter', ms: 100, approx: false },
  { key: 'human', ms: 213, approx: true, kind: 'human' },
];

/** "See it and react": reaction times of a few animals, people, and the player. */
export function animals(root: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    const mine = state.baselineMs;
    const rows: Row[] = [...ANIMALS];
    if (mine != null) rows.push({ key: 'you', ms: Math.round(mine), approx: false, kind: 'you' });
    rows.sort((a, b) => a.ms - b.ms);
    const scaleMax = Math.max(250, ...rows.map((r) => r.ms));

    const row = (r: Row) =>
      h(
        'div',
        { class: `ani-row${r.kind ? ` is-${r.kind}` : ''}` },
        h(
          'div',
          { class: 'ani-head' },
          h('span', { class: 'ani-name' }, t(`ani.${r.key}`)),
          h('span', { class: 'ani-val' }, `${r.approx ? '~' : ''}${r.from != null ? `${fmtNum(r.from)}–` : ''}${fmtNum(r.ms)} ${t('unit.ms')}`),
        ),
        h('div', { class: 'ani-track' }, h('div', { class: 'ani-fill', style: { width: `${(r.ms / scaleMax) * 100}%` } })),
        h('span', { class: 'ani-how' }, t(`ani.${r.key}.how`)),
      );

    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t('ani.title')),
          h('p', { class: 'sub' }, t('ani.lead')),
          h(
            'div',
            { class: 'card stack', role: 'img', 'aria-label': t('ani.title') },
            h('p', { class: 'small', style: { margin: 0 } }, t('ani.unit')),
            rows.map(row),
            h('p', { class: 'small', style: { margin: 0 } }, t('ani.approx')),
            mine != null ? h('p', { class: 'small', style: { margin: 0 } }, t('ani.youNote')) : null,
          ),
          h(
            'div',
            { class: 'card stack' },
            h('h2', { class: 'sec-title' }, t('ani.humanTitle')),
            [1, 2, 3].map((n) => h('p', { style: { margin: 0 } }, t(`ani.human.${n}`))),
          ),
          h('div', { class: 'card stack' }, h('h2', { class: 'sec-title' }, t('ani.snakeTitle')), h('p', { style: { margin: 0 } }, t('ani.snake'))),
          h('p', { class: 'small', style: { margin: 0 } }, t('ani.note')),
        ],
        [button(t('common.back'), resolve, 'ghost')],
      ),
    );
  });
}
