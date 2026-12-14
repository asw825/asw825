import './screens.css';
import { reactionIndex, type Levels } from '../core/level';
import { state } from '../core/storage';
import { GAMES } from '../games';
import { fmtNum, getLang, t } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';
import { signed, tierCard } from './util';

/**
 * Explains the level test before it starts (3 games, about 3 minutes).
 * The first (placement) test cannot be cancelled. Resolves false if the player backs out.
 */
export function testIntro(root: HTMLElement, first: boolean, _rounds: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t(first ? 'lvl.introFirst.title' : 'lvl.intro.title')),
          h('ul', { class: 'bullets plain' }, [1, 2, 3].map((n) => h('li', null, t(`lvl.intro.${n}`)))),
        ],
        [button(t('common.start'), () => resolve(true)), first ? null : button(t('common.back'), () => resolve(false), 'ghost')].filter(
          (b): b is HTMLButtonElement => b != null,
        ),
      ),
    );
  });
}

const deltaClass = (d: number) => (d > 0 ? 'up' : d < 0 ? 'down' : 'small');

/**
 * "Where am I": tier, Reaction Index, points to next tier, per-game level bars,
 * history of tests. When `before` is given (right after a test), also shows the change.
 */
export function levelScreen(root: HTMLElement, before?: { index: number; levels: Levels }): Promise<void> {
  return new Promise<void>((resolve) => {
    const index = reactionIndex(state.levels);
    const known = GAMES.map((g) => state.levels[g.id]).filter((v): v is number => v != null);
    const hi = Math.max(...known);
    const lo = Math.min(...known);
    const mark = known.length >= 2 && hi - lo > 1e-9;

    const indexDelta = before ? index - before.index : null;
    const hero = tierCard(index);
    if (indexDelta != null) {
      hero.append(
        h('div', { class: 'row', style: { gap: '8px' } }, h('span', { class: 'small' }, t('lvl.change')), h('span', { class: `delta-big ${deltaClass(indexDelta)}` }, signed(indexDelta))),
      );
    }

    const rows = GAMES.map((g) => {
      const lv = state.levels[g.id];
      const prev = before?.levels[g.id];
      const d = lv != null && prev != null ? lv - prev : null;
      const showD = d != null && Math.abs(d) >= 0.05;
      const pct = lv == null ? 0 : Math.round(((Math.min(10, Math.max(1, lv)) - 1) / 9) * 100);
      return h(
        'div',
        { class: 'lv-row' },
        h(
          'div',
          { class: 'lv-head' },
          h(
            'span',
            { class: 'lv-name' },
            t(g.nameKey),
            mark && lv === hi ? h('span', { class: 'tag' }, t('lvl.strongest')) : null,
            mark && lv === lo ? h('span', { class: 'tag weak' }, t('lvl.weakest')) : null,
          ),
          h(
            'span',
            { class: 'lv-val' },
            lv == null ? '–' : fmtNum(lv, 1),
            showD ? h('span', { class: `lv-delta ${deltaClass(d)}` }, signed(d, 1)) : null,
          ),
        ),
        h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: { width: `${pct}%` } })),
      );
    });

    const tests = state.history.filter((s) => s.kind === 'test').reverse().slice(0, 8);
    const history = tests.length
      ? h(
          'div',
          { class: 'card stack' },
          h('h2', { class: 'sec-title' }, t('lvl.history')),
          h(
            'ul',
            { class: 'hist' },
            tests.map((s) =>
              h('li', null, h('span', null, new Date(s.at).toLocaleDateString(getLang())), h('strong', null, s.index != null ? fmtNum(s.index) : '–')),
            ),
          ),
        )
      : null;

    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t('lvl.title')),
          hero,
          h('div', { class: 'card stack' }, h('div', { class: 'row between' }, h('h2', { class: 'sec-title' }, t('lvl.games')), h('span', { class: 'small' }, t('lvl.scale'))), rows),
          history,
          h('div', { class: 'card note-card' }, h('h3', null, t('lvl.noteTitle')), h('p', null, t('lvl.note'))),
        ],
        [button(t('common.done'), resolve)],
      ),
    );
  });
}
