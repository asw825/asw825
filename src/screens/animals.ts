import './screens.css';
import '../i18n/animals';
import { fmtNum, t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

interface Row {
  key: string;
  /** Fastest flicker the eye still detects (critical flicker fusion), Hz. */
  hz: number;
  /** Rounded from secondary sources rather than a single reported value. */
  approx: boolean;
  human?: boolean;
}

/** Sorted slow → fast. Only species whose figures could be checked are listed. */
const ROWS: readonly Row[] = [
  { key: 'eel', hz: 14, approx: true },
  { key: 'turtle', hz: 15, approx: true },
  { key: 'human', hz: 60, approx: true, human: true },
  { key: 'dog', hz: 75, approx: true },
  { key: 'pigeon', hz: 75, approx: true },
  { key: 'chicken', hz: 87, approx: true },
  { key: 'falcon', hz: 129, approx: false },
  { key: 'flycatcher', hz: 146, approx: false },
  { key: 'bee', hz: 200, approx: true },
  { key: 'fly', hz: 250, approx: true },
];
const MAX_HZ = 250;

/** A fun comparison: how fast a flicker different animals can see, with humans marked. */
export function animals(root: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    const row = (r: Row) =>
      h(
        'div',
        { class: `ani-row${r.human ? ' is-human' : ''}` },
        h(
          'div',
          { class: 'ani-head' },
          h('span', { class: 'ani-name' }, t(`ani.${r.key}`), r.human ? h('span', { class: 'ani-you' }, t('ani.you')) : null),
          h('span', { class: 'ani-val' }, `${r.approx ? '~' : ''}${fmtNum(r.hz)}`),
        ),
        h('div', { class: 'ani-track' }, h('div', { class: 'ani-fill', style: { width: `${(r.hz / MAX_HZ) * 100}%` } })),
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
            ROWS.map(row),
            h('p', { class: 'small', style: { margin: 0 } }, t('ani.approx')),
          ),
          h(
            'div',
            { class: 'card stack' },
            h('h2', { class: 'sec-title' }, t('ani.humanTitle')),
            [1, 2, 3].map((n) => h('p', { style: { margin: 0 } }, t(`ani.human.${n}`))),
          ),
          h('div', { class: 'card stack' }, h('h2', { class: 'sec-title' }, t('ani.whyTitle')), h('p', { style: { margin: 0 } }, t('ani.why'))),
          h('p', { class: 'small', style: { margin: 0 } }, t('ani.note')),
        ],
        [button(t('common.back'), resolve, 'ghost')],
      ),
    );
  });
}
