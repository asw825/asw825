import './screens.css';
import '../i18n/packs';
import { state } from '../core/storage';
import { PACKS } from '../games';
import type { GameDef, GameId } from '../games/types';
import { fmtNum, t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

/**
 * Sport packs: each pack's games, with the level reached in it so far.
 * Tapping a game resolves with its id; Back resolves null.
 * Pack rounds only move the game's own training level.
 */
export function packs(root: HTMLElement): Promise<GameId | null> {
  return new Promise<GameId | null>((resolve) => {
    const card = (def: GameDef) => {
      const lv = state.trainLevels[def.id];
      return h(
        'button',
        { class: 'card pr-card', type: 'button', onclick: () => resolve(def.id) },
        h(
          'span',
          { class: 'pr-main' },
          h('span', { class: 'pr-name' }, t(def.nameKey)),
          def.tutorialKeys.length ? h('span', { class: 'pr-desc' }, t(def.tutorialKeys[0])) : null,
        ),
        h('span', { class: 'pr-side' }, lv != null ? h('span', { class: 'pr-lv' }, t('prac.lv', { n: fmtNum(lv, 1) })) : h('span', { class: 'badge' }, t('prac.new'))),
      );
    };
    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t('pack.title')),
          h('p', { class: 'sub' }, t('pack.intro')),
          ...PACKS.flatMap((p) => [
            h('h2', { class: 'sec-title' }, t(p.nameKey)),
            h('p', { class: 'small', style: { margin: '0 0 8px' } }, t(p.descKey)),
            h('div', { class: 'pr-list' }, p.games.map(card)),
          ]),
        ],
        [button(t('common.back'), () => resolve(null), 'ghost')],
      ),
    );
  });
}
