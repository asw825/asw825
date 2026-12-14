import './screens.css';
import { state } from '../core/storage';
import { CORE_GAMES, EXTRA_GAMES } from '../games';
import type { GameDef, GameId } from '../games/types';
import { fmtNum, t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

/**
 * Practice: list of every game (name, one-line description, current level if any).
 * Tapping one resolves with its id; Back resolves null.
 * A practice round does not change the official level.
 */
export function practice(root: HTMLElement): Promise<GameId | null> {
  return new Promise<GameId | null>((resolve) => {
    const played = new Set<GameId>();
    for (const s of state.history) for (const r of s.results) played.add(r.gameId);

    const card = (def: GameDef) => {
      const lv = state.levels[def.id] ?? state.trainLevels[def.id];
      const isNew = !played.has(def.id);
      return h(
        'button',
        { class: 'card pr-card', type: 'button', onclick: () => resolve(def.id) },
        h(
          'span',
          { class: 'pr-main' },
          h('span', { class: 'pr-name' }, t(def.nameKey)),
          def.tutorialKeys.length ? h('span', { class: 'pr-desc' }, t(def.tutorialKeys[0])) : null,
        ),
        lv != null || isNew
          ? h(
              'span',
              { class: 'pr-side' },
              lv != null ? h('span', { class: 'pr-lv' }, t('prac.lv', { n: fmtNum(lv, 1) })) : null,
              isNew ? h('span', { class: 'badge' }, t('prac.new')) : null,
            )
          : null,
      );
    };

    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t('prac.title')),
          h('p', { class: 'sub' }, t('prac.intro')),
          h('h2', { class: 'sec-title' }, t('prac.core')),
          h('div', { class: 'pr-list' }, CORE_GAMES.map(card)),
          h('h2', { class: 'sec-title' }, t('prac.more')),
          h('div', { class: 'pr-list' }, EXTRA_GAMES.map(card)),
        ],
        [button(t('common.back'), () => resolve(null), 'ghost')],
      ),
    );
  });
}
