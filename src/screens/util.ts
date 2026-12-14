import './screens.css';
import { pointsToNextTier, TIER_FLOORS, tierKey, tierOf } from '../core/level';
import { fmtNum, t, tn } from '../i18n';
import { h } from '../ui/dom';

/** Card with tier name, Reaction Index, progress to next tier. Shared by home and level screens. */
export function tierCard(index: number): HTMLElement {
  const tier = tierOf(index);
  const next = pointsToNextTier(index);
  const floor = TIER_FLOORS[tier - 1];
  const ceil = tier === 5 ? 100 : TIER_FLOORS[tier];
  const pct = tier === 5 ? 100 : Math.round(((index - floor) / (ceil - floor)) * 100);
  return h(
    'div',
    { class: 'card hero-card' },
    h('p', { class: 'eyebrow' }, t('home.index')),
    h('h2', { class: 'tier-name' }, t(tierKey(tier))),
    h('div', { class: 'index-row' }, h('span', { class: 'big-number' }, fmtNum(index)), h('span', { class: 'index-max' }, '/100')),
    h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct }, h('div', { class: 'bar-fill', style: { width: `${pct}%` } })),
    h('div', { class: 'small' }, next == null ? t('tier.top') : tn('tier.toNext', next)),
  );
}

/** Button with a main label and a small second line. */
export function stackButton(
  main: (Node | string | null)[],
  sub: string | null,
  onClick: () => void,
  kind: 'primary' | 'ghost' = 'primary',
): HTMLButtonElement {
  return h(
    'button',
    { class: `btn btn-${kind} btn-stack`, type: 'button', onclick: onClick },
    h('span', { class: 'btn-main' }, main),
    sub ? h('span', { class: 'btn-sub' }, sub) : null,
  );
}

/** Signed whole number with a real minus sign. */
export const signed = (n: number, digits = 0): string => {
  const s = fmtNum(Math.abs(n), digits);
  return n > 0 ? `+${s}` : n < 0 ? `−${s}` : s;
};
