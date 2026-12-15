import './screens.css';
import '../i18n/exam';
import '../i18n/animals';
import '../i18n/packs';
import { daysUntilExam, examAvailable, streakDays } from '../core/exam';
import { reactionIndex } from '../core/level';
import { state } from '../core/storage';
import { PACKS_ENABLED } from '../games';
import { extrasUnlocked, fullTrainingSessions, testGames, UNLOCK_AFTER_SESSIONS } from '../games/session';
import { t, tn } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';
import { examMinutes } from './level';
import { stackButton, tierCard } from './util';

export type HomeAction = 'train' | 'test' | 'level' | 'practice' | 'settings' | 'animals' | 'calendar' | 'packs';

/** Home: official tier and index, start training, weekly exam (enabled once a week), practice, calendar, level details, settings. */
export function home(root: HTMLElement): Promise<HomeAction> {
  return new Promise<HomeAction>((resolve) => {
    const index = reactionIndex(state.levels);
    const streak = streakDays();
    const available = examAvailable();
    const exam = stackButton(
      [t('home.test'), available ? h('span', { class: 'badge' }, t('home.exam.open')) : null],
      available ? tn('home.exam.sub', examMinutes(testGames(false).length)) : tn('home.exam.wait', daysUntilExam()),
      () => {
        if (available) resolve('test');
      },
      'ghost',
    );
    if (!available) exam.disabled = true;
    mount(
      root,
      screen(
        [
          h('div', { class: 'home-head' }, h('h1', { class: 'app-name' }, t('app.name')), streak >= 1 ? h('p', { class: 'streak' }, tn('home.streak', streak)) : null),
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
          PACKS_ENABLED
            ? h(
            'button',
            { class: 'card home-link', type: 'button', onclick: () => resolve('packs') },
            h(
              'span',
              { class: 'home-link-main' },
              h('span', { class: 'home-link-title' }, t('pack.link')),
              h('span', { class: 'small' }, t('pack.linkSub')),
            ),
            h('span', { class: 'home-link-arrow', 'aria-hidden': 'true' }, '›'),
          )
            : null,
        ],
        [
          stackButton([t('home.start')], t('home.startSub'), () => resolve('train')),
          extrasUnlocked() ? null : h('p', { class: 'small hint' }, tn('home.unlock', Math.max(1, UNLOCK_AFTER_SESSIONS - fullTrainingSessions()))),
          exam,
          h(
            'div',
            { class: 'btn-grid2' },
            button(t('home.practice'), () => resolve('practice'), 'ghost'),
            button(t('home.calendar'), () => resolve('calendar'), 'ghost'),
            button(t('home.level'), () => resolve('level'), 'ghost'),
            button(t('home.settings'), () => resolve('settings'), 'ghost'),
          ),
        ],
      ),
    );
  });
}
