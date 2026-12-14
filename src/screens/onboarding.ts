import './screens.css';
import type { AgeBand, Hand } from '../core/storage';
import { save, state } from '../core/storage';
import { getLang, LANG_NAMES, LANGS, setLang, t, type Lang } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

const TOTAL = 3;
const AGES: AgeBand[] = ['u20', '20s', '30s', '40s', '50s', '60p'];

/**
 * First run: language → safety notice → handedness and optional age band.
 * Writes the choices to state (lang, safetyAccepted, hand, ageBand), calls setLang and save().
 */
export function onboarding(root: HTMLElement): Promise<void> {
  return new Promise<void>((resolve) => {
    let step = 0;

    const header = () =>
      h(
        'div',
        { class: 'stack', style: { gap: '8px' } },
        h('div', { class: 'dots' }, Array.from({ length: TOTAL }, (_, i) => h('span', { class: `dot${i <= step ? ' is-on' : ''}` }))),
        h('p', { class: 'eyebrow' }, t('onb.step', { n: step + 1, total: TOTAL })),
      );

    const choice = (label: string, selected: boolean, onClick: () => void, extra = '') =>
      h('button', { class: `choice${selected ? ' is-selected' : ''} ${extra}`, type: 'button', 'aria-pressed': selected, onclick: onClick }, label);

    const stepLang = () => {
      const cur = getLang();
      const pick = (l: Lang) => {
        state.lang = l;
        setLang(l);
        save();
        render();
      };
      mount(
        root,
        screen(
          [
            header(),
            h('h1', { class: 'title' }, t('onb.lang.title')),
            h('p', { class: 'sub' }, t('onb.lang.sub')),
            h('div', { class: 'stack' }, LANGS.map((l) => choice(LANG_NAMES[l], l === cur, () => pick(l), 'is-wide'))),
          ],
          [
            button(t('common.continue'), () => {
              state.lang = getLang();
              save();
              step = 1;
              render();
            }),
          ],
        ),
      );
    };

    const stepSafety = () =>
      mount(
        root,
        screen(
          [
            header(),
            h('h1', { class: 'title' }, t('onb.safety.title')),
            h('ul', { class: 'bullets' }, [1, 2, 3, 4].map((n) => h('li', null, t(`onb.safety.${n}`)))),
          ],
          [
            button(t('onb.safety.ok'), () => {
              state.safetyAccepted = true;
              save();
              step = 2;
              render();
            }),
          ],
        ),
      );

    const stepYou = () => {
      const handBtn = (hand: Hand) =>
        choice(t(`onb.hand.${hand}`), state.hand === hand, () => {
          state.hand = hand;
          render();
        });
      const ageBtn = (age: AgeBand | null) =>
        choice(
          t(age ? `onb.age.${age}` : 'onb.age.none'),
          state.ageBand === age,
          () => {
            state.ageBand = age;
            render();
          },
          age ? '' : 'is-center',
        );
      mount(
        root,
        screen(
          [
            header(),
            h('h1', { class: 'title' }, t('onb.you.title')),
            h('div', { class: 'stack' }, h('p', { class: 'choice-label' }, t('onb.hand.label')), h('div', { class: 'choice-grid cols-2' }, handBtn('right'), handBtn('left'))),
            h(
              'div',
              { class: 'stack' },
              h('p', { class: 'choice-label' }, t('onb.age.label')),
              h('div', { class: 'choice-grid cols-3' }, AGES.map((a) => ageBtn(a))),
              ageBtn(null),
              h('p', { class: 'small', style: { margin: 0 } }, t('onb.age.note')),
            ),
          ],
          [
            button(t('common.continue'), () => {
              save();
              resolve();
            }),
          ],
        ),
      );
    };

    const render = () => {
      const body = root.querySelector('.screen-body');
      const top = body?.scrollTop ?? 0;
      [stepLang, stepSafety, stepYou][step]();
      const nb = root.querySelector('.screen-body');
      if (nb && step === 2) nb.scrollTop = top;
    };

    render();
  });
}
