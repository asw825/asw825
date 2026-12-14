import './screens.css';
import '../i18n/animals';
import { reactionIndex } from '../core/level';
import { lastTest, state, testDue } from '../core/storage';
import { extrasUnlocked, fullTrainingSessions, UNLOCK_AFTER_SESSIONS } from '../games/session';
import { t, tn } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';
import { stackButton, tierCard } from './util';

export type HomeAction = 'train' | 'test' | 'level' | 'practice' | 'settings' | 'animals';

/** Home: current tier and index, start training, level test (badge when due), practice, level details, settings. */
export function home(root: HTMLElement): Promise<HomeAction> {
  return new Promise<HomeAction>((resolve) => {
    const index = reactionIndex(state.levels);
    const last = lastTest();
    let lastText: string | null = null;
    if (last) {
      const days = Math.max(0, Math.floor((Date.now() - last.at) / 86_400_000));
      lastText = t('home.lastTest', { when: days === 0 ? t('time.today') : tn('time.daysAgo', days) });
    }
    mount(
      root,
      screen(
        [
          h('h1', { class: 'app-name' }, t('app.name')),
          tierCard(index),
          h(
            'button',
            { class: 'card home-link', type: 'button', onclick: () => resolve('animals') },
            h(
              'span',
              { class: 'home-link-main' },
              h('span', { class: 'home-link-title' }, t('ani.link')),
              h('span', { class: 'small' }, t('ani.linkSub')),
            ),
            h('span', { class: 'home-link-arrow', 'aria-hidden': 'true' }, '›'),
          ),
        ],
        [
          stackButton([t('home.start')], t('home.startSub'), () => resolve('train')),
          extrasUnlocked() ? null : h('p', { class: 'small hint' }, tn('home.unlock', Math.max(1, UNLOCK_AFTER_SESSIONS - fullTrainingSessions()))),
          stackButton(
            [t('home.test'), testDue() ? h('span', { class: 'badge' }, t('home.due')) : null],
            lastText,
            () => resolve('test'),
            'ghost',
          ),
          h(
            'div',
            { class: 'btn-row3' },
            button(t('home.practice'), () => resolve('practice'), 'ghost'),
            button(t('home.level'), () => resolve('level'), 'ghost'),
            button(t('home.settings'), () => resolve('settings'), 'ghost'),
          ),
        ],
      ),
    );
  });
}
