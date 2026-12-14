import './screens.css';
import { state, type SessionKind } from '../core/storage';
import type { GameDef } from '../games/types';
import { runGame } from '../games/runner';
import { t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

/**
 * First time a game is played: its steps (def.tutorialKeys), then 3 slow practice
 * trials with runGame in 'tutorial' mode, then an "I'm ready" button.
 */
export async function tutorial(root: HTMLElement, def: GameDef): Promise<void> {
  for (;;) {
    const go = await new Promise<boolean>((resolve) => {
      mount(
        root,
        screen(
          [
            h('p', { class: 'eyebrow' }, t('tut.title')),
            h('h1', { class: 'title' }, t(def.nameKey)),
            def.tutorialKeys.length ? h('ol', { class: 'steps' }, def.tutorialKeys.map((k) => h('li', null, h('span', null, t(k))))) : null,
          ],
          [button(t('tut.try'), () => resolve(true)), button(t('common.skip'), () => resolve(false), 'ghost')],
        ),
      );
    });
    if (!go) return;
    await runGame(root, def, { mode: 'tutorial', durationMs: 45000, startLevel: 1, maxTrials: 3 });
    const ready = await new Promise<boolean>((resolve) => {
      mount(
        root,
        screen(
          [
            h(
              'div',
              { class: 'stack', style: { margin: 'auto 0' } },
              h('h1', { class: 'title' }, t('tut.done')),
              h('p', { class: 'sub' }, t('tut.doneBody')),
            ),
          ],
          [button(t('tut.ready'), () => resolve(true)), button(t('tut.again'), () => resolve(false), 'ghost')],
        ),
      );
    });
    if (ready) return;
  }
}

/** Short "next up" card before each round: game name, round i of n, one-line reminder. */
export function gameIntro(
  root: HTMLElement,
  def: GameDef,
  index: number,
  total: number,
  kind: SessionKind,
): Promise<void> {
  return new Promise<void>((resolve) => {
    mount(
      root,
      screen(
        [
          h(
            'div',
            { class: 'card hero-card' },
            h(
              'div',
              { class: 'row between' },
              h('p', { class: 'eyebrow' }, t('intro.round', { i: index + 1, n: total })),
              state.strobe && def.supportsStrobe && kind === 'train' ? h('span', { class: 'badge warn' }, t('intro.strobe')) : null,
            ),
            h('h1', { class: 'title' }, t(def.nameKey)),
            def.tutorialKeys.length ? h('p', { class: 'lead' }, t(def.tutorialKeys[0])) : null,
            h('p', { class: 'small', style: { margin: 0 } }, t(kind === 'test' ? 'intro.test' : 'intro.train')),
          ),
        ],
        [button(t('common.start'), resolve)],
      ),
    );
  });
}
