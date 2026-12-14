import './screens.css';
import type { Hand } from '../core/storage';
import { exportState, importState, resetAll, save, state } from '../core/storage';
import { GAMES } from '../games';
import { fmtMs, getLang, LANG_NAMES, LANGS, setLang, t, type Lang } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';
import { calibration } from './calibration';
import { evidence } from './evidence';

type Exit = 'back' | 'baseline' | 'evidence';

/** Language, sound, handedness, replay tutorials, redo calibration, reset data, about/evidence note. */
export async function settings(root: HTMLElement): Promise<void> {
  let scroll = 0;
  let tutorialsNote = false;
  for (;;) {
    const exit = await view(root, scroll, tutorialsNote, (s, n) => {
      scroll = s;
      tutorialsNote = n;
    });
    if (exit === 'back') return;
    if (exit === 'evidence') {
      await evidence(root);
      root.replaceChildren(); // so the settings view restores the saved scroll, not the studies screen's
      continue;
    }
    const ms = await calibration(root);
    if (ms != null) {
      state.baselineMs = ms;
      save();
    }
  }
}

function view(root: HTMLElement, scroll0: number, note0: boolean, remember: (scroll: number, note: boolean) => void): Promise<Exit> {
  return new Promise<Exit>((res) => {
    let note = note0;
    let confirming = false;
    let restoring = false;
    let copied = false;
    let copyText: string | null = null;
    let pasted = '';
    let alive = true;
    const resolve = (e: Exit) => {
      alive = false;
      res(e);
    };

    const choice = (label: string, selected: boolean, onClick: () => void) =>
      h('button', { class: `choice${selected ? ' is-selected' : ''}`, type: 'button', 'aria-pressed': selected, onclick: onClick }, label);

    const section = (title: string, ...children: (Node | null)[]) =>
      h('div', { class: 'card stack' }, h('h2', { class: 'sec-title' }, title), children);

    const copyData = () => {
      const text = exportState();
      const fail = () => {
        copied = false;
        copyText = text;
        render();
        const ta = root.querySelector<HTMLTextAreaElement>('#data-copy');
        if (ta) {
          ta.focus();
          ta.select();
          ta.setSelectionRange(0, text.length);
        }
      };
      try {
        navigator.clipboard.writeText(text).then(
          () => {
            if (!alive) return;
            copyText = null;
            copied = true;
            render();
            setTimeout(() => {
              if (!alive) return;
              copied = false;
              render();
            }, 2000);
          },
          fail,
        );
      } catch {
        fail();
      }
    };

    const render = () => {
      const prev = root.querySelector('.screen-body');
      const top = prev ? prev.scrollTop : scroll0;
      const lang = getLang();
      const body = [
        h('h1', { class: 'title' }, t('set.title')),
        section(
          t('set.language'),
          h(
            'div',
            { class: 'choice-grid cols-3' },
            LANGS.map((l: Lang) =>
              choice(LANG_NAMES[l], l === lang, () => {
                state.lang = l;
                setLang(l);
                save();
                render();
              }),
            ),
          ),
        ),
        section(
          t('set.sound'),
          h(
            'div',
            { class: 'choice-grid cols-2' },
            choice(t('set.on'), state.sound, () => {
              state.sound = true;
              save();
              render();
            }),
            choice(t('set.off'), !state.sound, () => {
              state.sound = false;
              save();
              render();
            }),
          ),
        ),
        section(
          t('set.hand'),
          h(
            'div',
            { class: 'choice-grid cols-2' },
            (['right', 'left'] as Hand[]).map((hand) =>
              choice(t(`onb.hand.${hand}`), state.hand === hand, () => {
                state.hand = hand;
                save();
                render();
              }),
            ),
          ),
        ),
        section(
          t('set.strobe'),
          h(
            'div',
            { class: 'choice-grid cols-2' },
            choice(t('set.on'), state.strobe, () => {
              state.strobe = true;
              save();
              render();
            }),
            choice(t('set.off'), !state.strobe, () => {
              state.strobe = false;
              save();
              render();
            }),
          ),
          h('p', { class: 'small', style: { margin: 0 } }, t('set.strobe.body')),
          h('p', { class: 'small', style: { margin: 0 } }, t('set.strobe.games', { games: GAMES.filter((g) => g.supportsStrobe).map((g) => t(g.nameKey)).join(', ') })),
          h('p', { class: 'small warn-text', style: { margin: 0 } }, t('set.strobe.warn')),
        ),
        h(
          'div',
          { class: 'card stack' },
          button(
            t('set.tutorials'),
            () => {
              state.tutorialsSeen = [];
              save();
              note = true;
              render();
            },
            'ghost',
          ),
          note ? h('p', { class: 'small', style: { margin: 0 }, role: 'status' }, t('set.tutorialsDone')) : null,
          button(
            t('set.baseline'),
            () => {
              remember(root.querySelector('.screen-body')?.scrollTop ?? 0, note);
              resolve('baseline');
            },
            'ghost',
          ),
          h('p', { class: 'small', style: { margin: 0 } }, t('set.baselineNow', { ms: fmtMs(state.baselineMs) })),
        ),
        h(
          'div',
          { class: 'card stack about' },
          h('h2', { class: 'sec-title' }, t('set.about')),
          [1, 2, 3, 4, 5, 6].map((n) => h('p', null, t(`set.about.${n}`))),
          button(
            t('set.studies'),
            () => {
              remember(root.querySelector('.screen-body')?.scrollTop ?? 0, note);
              resolve('evidence');
            },
            'ghost',
          ),
        ),
        section(
          t('set.data'),
          h('p', { class: 'small', style: { margin: 0 } }, t('set.data.body')),
          button(t('set.copy'), copyData, 'ghost'),
          copied ? h('p', { class: 'small go-text', style: { margin: 0 }, role: 'status' }, t('set.copied')) : null,
          copyText != null
            ? h(
                'div',
                { class: 'stack' },
                h('p', { class: 'small warn-text', style: { margin: 0 }, role: 'status' }, t('set.copyFail')),
                h('textarea', { class: 'data-box', id: 'data-copy', readonly: true, 'aria-label': t('set.dataText'), rows: 5 }, copyText),
              )
            : null,
          button(
            t('set.restore'),
            () => {
              restoring = true;
              pasted = '';
              render();
            },
            'ghost',
          ),
        ),
        button(
          t('set.reset'),
          () => {
            confirming = true;
            render();
          },
          'plain',
        ),
      ];
      const el = screen(body, [button(t('common.back'), () => resolve('back'))]);
      if (confirming) {
        el.append(
          h(
            'div',
            { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
            h(
              'div',
              { class: 'dialog' },
              h('h2', null, t('set.resetTitle')),
              h('p', { class: 'sub' }, t('set.resetBody')),
              h(
                'button',
                {
                  class: 'btn btn-danger',
                  type: 'button',
                  onclick: () => {
                    resetAll();
                    location.reload();
                  },
                },
                t('set.resetConfirm'),
              ),
              button(
                t('scr.cancel'),
                () => {
                  confirming = false;
                  render();
                },
                'ghost',
              ),
            ),
          ),
        );
      }
      if (restoring) {
        const err = h('p', { class: 'small err-text', style: { margin: 0 }, role: 'alert', hidden: true }, t('set.restoreBad'));
        const ta = h('textarea', { class: 'data-box', 'aria-label': t('set.restoreTitle'), rows: 6, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' });
        ta.value = pasted;
        ta.addEventListener('input', () => {
          pasted = ta.value;
          err.hidden = true;
        });
        el.append(
          h(
            'div',
            { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
            h(
              'div',
              { class: 'dialog' },
              h('h2', null, t('set.restoreTitle')),
              h('p', { class: 'sub' }, t('set.restoreBody')),
              ta,
              err,
              h(
                'button',
                {
                  class: 'btn btn-danger',
                  type: 'button',
                  onclick: () => {
                    if (importState(ta.value.trim())) location.reload();
                    else err.hidden = false;
                  },
                },
                t('set.restoreConfirm'),
              ),
              button(
                t('scr.cancel'),
                () => {
                  restoring = false;
                  render();
                },
                'ghost',
              ),
            ),
          ),
        );
      }
      mount(root, el);
      const nb = root.querySelector('.screen-body');
      if (nb) nb.scrollTop = top;
    };
    render();
  });
}
