import '../i18n/evidence';
import './screens.css';
import { gameById } from '../games';
import type { GameId } from '../games/types';
import { t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

type Strength = 'strong' | 'moderate' | 'limited';

interface Topic {
  id: number;
  games: GameId[];
  /** Other things the topic relates to: i18n keys (resolved with t()). */
  other?: string[];
  strength: Strength;
  /** Has a short qualifier (key ev.tN.q) next to the strength label. */
  qualifier?: boolean;
  refs: string[];
}

const OVERVIEW = 'Appelbaum & Erickson (2018), International Review of Sport and Exercise Psychology';

const TOPICS: Topic[] = [
  { id: 1, games: ['targetTap'], strength: 'strong', refs: ['Hick (1952), Quarterly Journal of Experimental Psychology', 'Hyman (1953), Journal of Experimental Psychology'] },
  { id: 2, games: ['targetTap', 'stickDrop'], strength: 'limited', refs: ['Wells et al. (2014), Journal of Sports Science and Medicine'] },
  { id: 3, games: [], other: ['ev.rel.general'], strength: 'limited', refs: ['Deveau, Ozer & Seitz (2014), Current Biology', 'Clark et al. (2012), PLoS ONE'] },
  { id: 4, games: ['track3'], strength: 'limited', qualifier: true, refs: ['Romeas, Guldner & Faubert (2016), Psychology of Sport and Exercise', 'Harenberg et al. (2022), Science and Medicine in Football'] },
  { id: 5, games: ['sideFlash'], strength: 'moderate', qualifier: true, refs: ['Rebok et al. (2014), Journal of the American Geriatrics Society'] },
  { id: 6, games: [], other: ['set.strobe'], strength: 'limited', refs: ['Wilkins & Appelbaum (2020), International Review of Sport and Exercise Psychology'] },
  { id: 7, games: ['goNoGo'], strength: 'limited', refs: [] },
  { id: 8, games: [], other: ['ev.rel.general'], strength: 'strong', qualifier: true, refs: ['Simons et al. (2016), Psychological Science in the Public Interest', 'Green & Bavelier (2003), Nature'] },
  { id: 9, games: [], other: ['wu.title'], strength: 'strong', qualifier: true, refs: ['Rawstron, Burley & Elder (2005), Journal of Pediatric Ophthalmology and Strabismus', 'Talens-Estarelles et al. (2023), Contact Lens and Anterior Eye'] },
  { id: 10, games: [], other: ['ev.rel.all'], strength: 'limited', refs: ['Wilson et al. (2019), Nature Communications'] },
  { id: 11, games: [], other: ['ev.rel.all'], strength: 'moderate', refs: ['Pronk et al. (2020), Behavior Research Methods'] },
];

const STRENGTHS: Strength[] = ['strong', 'moderate', 'limited'];

const strengthLabel = (s: Strength) =>
  h('span', { class: `str str-${s}` }, h('span', { class: 'sdot', 'aria-hidden': 'true' }), t(`ev.str.${s}`));

function topicCard(tp: Topic): HTMLElement {
  const what = [...tp.games.map((g) => t(gameById(g).nameKey)), ...(tp.other ?? []).map((k) => t(k))].join(', ');
  return h(
    'div',
    { class: 'card stack ev-card' },
    h('h2', { class: 'sec-title' }, t(`ev.t${tp.id}.title`)),
    h('p', { class: 'ev-rel' }, t('ev.rel', { what })),
    h('p', { class: 'ev-body' }, t(`ev.t${tp.id}.body`)),
    h('p', { class: 'ev-str' }, strengthLabel(tp.strength), tp.qualifier ? h('span', { class: 'ev-q' }, `(${t(`ev.t${tp.id}.q`)})`) : null),
    tp.refs.length ? h('ul', { class: 'ev-refs', 'aria-label': t('ev.refs') }, tp.refs.map((r) => h('li', null, r))) : null,
  );
}

/** Full-screen summary of the research behind the app, with an evidence-strength rating per topic. */
export function evidence(root: HTMLElement): Promise<void> {
  return new Promise<void>((resolve) => {
    const body = [
      h('h1', { class: 'title' }, t('ev.title')),
      h('p', { class: 'ev-lead' }, t('ev.lead')),
      h(
        'div',
        { class: 'card stack' },
        h('h2', { class: 'sec-title' }, t('ev.legend')),
        h('div', { class: 'ev-legend' }, STRENGTHS.map((s) => strengthLabel(s))),
        h('p', { class: 'small', style: { margin: 0 } }, t('ev.legend.note')),
      ),
      ...TOPICS.map(topicCard),
      h(
        'div',
        { class: 'card stack ev-card' },
        h('h2', { class: 'sec-title' }, t('ev.overview')),
        h('ul', { class: 'ev-refs' }, h('li', null, `Overview: ${OVERVIEW}`)),
      ),
      h('p', { class: 'small ev-note' }, t('ev.note')),
    ];
    mount(root, screen(body, [button(t('common.back'), () => resolve())]));
  });
}
