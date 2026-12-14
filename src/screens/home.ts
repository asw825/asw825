import './screens.css';
import { reactionIndex } from '../core/level';
import { lastTest, state, testDue } from '../core/storage';
import { t, tn } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';
import { stackButton, tierCard } from './util';

export type HomeAction = 'train' | 'test' | 'level' | 'practice' | 'settings';

/** Home: current tier and index, start training, level test (badge when due), level details, settings. */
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
        [h('h1', { class: 'app-name' }, t('app.name')), tierCard(index)],
        [
          stackButton([t('home.start')], t('home.startSub'), () => resolve('train')),
          stackButton(
            [t('home.test'), testDue() ? h('span', { class: 'badge' }, t('home.due')) : null],
            lastText,
            () => resolve('test'),
            'ghost',
          ),
          h('div', { class: 'btn-row' }, button(t('home.level'), () => resolve('level'), 'ghost'), button(t('home.settings'), () => resolve('settings'), 'ghost')),
        ],
      ),
    );
  });
}
