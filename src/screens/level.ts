import './screens.css';
import '../i18n/exam';
import type { ExamOutcome } from '../core/exam';
import { reactionIndex, tierKey, type Levels, type Tier } from '../core/level';
import { state } from '../core/storage';
import { GAMES } from '../games';
import { extrasUnlocked } from '../games/session';
import type { GameDef } from '../games/types';
import { fmtMs, fmtNum, getLang, t, tn } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';
import { lineChart } from './charts';
import { signed, tierCard } from './util';

/** Rounds run 45–60 s, plus about half a minute of eye warm-up. */
export const examMinutes = (rounds: number): number => Math.max(1, Math.round(rounds * 0.85 + 0.5));

/**
 * Explains the weekly exam (or the first, placement test) before it starts: how many games,
 * roughly how long and, for the weekly exam, the rules. The placement test cannot be cancelled.
 * Resolves false if the player backs out.
 */
export function testIntro(root: HTMLElement, first: boolean, rounds: number): Promise<boolean> {
  const minutes = examMinutes(rounds);
  const lines = first
    ? [tn('lvl.intro.games', rounds), tn('lvl.intro.time', minutes), t('lvl.intro.same'), t('lvl.intro.rest')]
    : [
        tn('lvl.intro.games', rounds),
        tn('lvl.intro.time', minutes),
        t('lvl.intro.weekly'),
        t('lvl.intro.tierOnly'),
        t('lvl.intro.rules'),
        t('lvl.intro.leave'),
      ];
  return new Promise<boolean>((resolve) => {
    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t(first ? 'lvl.introFirst.title' : 'lvl.intro.title')),
          h('ul', { class: 'bullets plain' }, lines.map((line) => h('li', null, line))),
        ],
        [button(t('common.start'), () => resolve(true)), first ? null : button(t('common.back'), () => resolve(false), 'ghost')].filter(
          (b): b is HTMLButtonElement => b != null,
        ),
      ),
    );
  });
}

const MAX_POINTS = 12;

/** Median reaction times (oldest first) of a game's last results, from any kind of session. */
function rtSeries(def: GameDef): number[] {
  const out: number[] = [];
  for (const s of state.history) for (const r of s.results) if (r.gameId === def.id && r.medianRtMs != null && Number.isFinite(r.medianRtMs)) out.push(r.medianRtMs);
  return out.slice(-MAX_POINTS);
}

const shortDate = (at: number) => new Date(at).toLocaleDateString(getLang(), { month: 'short', day: 'numeric' });

function gameTrend(def: GameDef, rts: number[]): HTMLElement {
  const first = rts[0];
  const last = rts[rts.length - 1];
  const diff = Math.round(last) - Math.round(first);
  const dir =
    diff < 0
      ? h('span', { class: 'trend-dir up' }, h('span', { 'aria-hidden': 'true' }, '↓ '), t('lvl.trend.faster', { ms: fmtMs(-diff) }))
      : diff > 0
        ? h('span', { class: 'trend-dir slow' }, h('span', { 'aria-hidden': 'true' }, '↑ '), t('lvl.trend.slower', { ms: fmtMs(diff) }))
        : h('span', { class: 'trend-dir' }, t('lvl.trend.same'));
  const name = t(def.nameKey);
  return h(
    'div',
    { class: 'trend' },
    h('div', { class: 'lv-head' }, h('span', { class: 'lv-name' }, name), h('span', { class: 'lv-val' }, fmtMs(last))),
    dir,
    lineChart({
      values: rts,
      height: 70,
      fmt: (v) => fmtNum(Math.round(v)),
      minSpan: 1,
      label: `${name}: ${fmtMs(last)}`,
    }),
  );
}

/** Trends card: Reaction Index across tests, and each game's reaction time (when there is enough data). */
function trendsCard(): HTMLElement {
  const tests = state.history.filter((s) => s.kind === 'test' && s.index != null);
  const parts: HTMLElement[] = [];
  if (tests.length >= 2) {
    const values = tests.slice(-MAX_POINTS).map((s) => s.index as number);
    const shown = tests.slice(-MAX_POINTS);
    parts.push(
      h(
        'div',
        { class: 'trend' },
        h('h3', { class: 'trend-title' }, t('lvl.trend.index')),
        lineChart({
          values,
          height: 140,
          fmt: (v) => fmtNum(Math.round(v)),
          lastLabel: true,
          minSpan: 1,
          xLabels: [shortDate(shown[0].at), shortDate(shown[shown.length - 1].at)],
          label: t('lvl.trend.index'),
        }),
      ),
    );
  }
  const perGame = GAMES.map((g) => ({ g, rts: rtSeries(g) })).filter((x) => x.rts.length >= 2);
  if (perGame.length) {
    parts.push(
      h('h3', { class: 'trend-title' }, t('lvl.trend.games')),
      h('p', { class: 'small', style: { margin: 0 } }, t('lvl.trend.gamesNote')),
      ...perGame.map((x) => gameTrend(x.g, x.rts)),
    );
  }
  return h(
    'div',
    { class: 'card stack' },
    h('h2', { class: 'sec-title' }, t('lvl.trends')),
    parts.length ? parts : h('p', { class: 'small', style: { margin: 0 } }, t('lvl.trend.none')),
  );
}

const tierName = (tier: Tier) => t(tierKey(tier));

/** Result banner shown at the top right after an exam. Text carries the meaning, colour only supports it. */
function outcomeBanner(o: ExamOutcome): HTMLElement {
  const vars = { tier: tierName(o.tier), from: o.kind === 'promoted' || o.kind === 'demoted' ? tierName(o.from) : '' };
  const glyph = { placed: '●', promoted: '▲', held: '✓', warning: '!', demoted: '▼' }[o.kind];
  const body = o.kind === 'warning' ? t('lvl.out.warning.body', vars) : o.kind === 'demoted' ? t('lvl.out.demoted.body') : null;
  return h(
    'div',
    { class: `outcome outcome-${o.kind}`, role: 'status' },
    h('span', { class: 'outcome-mark', 'aria-hidden': 'true' }, glyph),
    h('div', { class: 'outcome-text' }, h('h2', { class: 'outcome-title' }, t(`lvl.out.${o.kind}`, vars)), body ? h('p', { class: 'outcome-body' }, body) : null),
  );
}

const deltaClass = (d: number) => (d > 0 ? 'up' : d < 0 ? 'down' : 'small');

/**
 * "Where am I": official tier, Reaction Index, points to next tier, per-game level bars,
 * history of exams. Right after an exam, `outcome` adds a result banner and `before` the change.
 */
export function levelScreen(root: HTMLElement, before?: { index: number; levels: Levels; tier?: Tier | null }, outcome?: ExamOutcome): Promise<void> {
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

    const unlocked = extrasUnlocked();
    const shownGames = GAMES.filter((g) => state.levels[g.id] != null || unlocked);
    const rows = shownGames.map((g) => {
      const lv = state.levels[g.id];
      if (lv == null)
        return h('div', { class: 'lv-row is-muted' }, h('div', { class: 'lv-head' }, h('span', { class: 'lv-name' }, t(g.nameKey)), h('span', { class: 'lv-val small' }, t('lvl.notTested'))));
      const prev = before?.levels[g.id];
      const d = lv != null && prev != null ? lv - prev : null;
      const showD = d != null && Math.abs(d) >= 0.05;
      const pct = Math.round(((Math.min(10, Math.max(1, lv)) - 1) / 9) * 100);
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
            fmtNum(lv, 1),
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
              h(
                'li',
                null,
                h('span', { class: 'hist-date' }, new Date(s.at).toLocaleDateString(getLang())),
                s.tier != null ? h('span', { class: 'small' }, tierName(s.tier)) : null,
                h('strong', null, s.index != null ? fmtNum(s.index) : '–'),
              ),
            ),
          ),
        )
      : null;

    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t('lvl.title')),
          outcome ? outcomeBanner(outcome) : null,
          hero,
          h('div', { class: 'card stack' }, h('div', { class: 'row between' }, h('h2', { class: 'sec-title' }, t('lvl.games')), h('span', { class: 'small' }, t('lvl.scale'))), rows, unlocked ? null : h('p', { class: 'small', style: { margin: 0 } }, t('lvl.moreGames'))),
          trendsCard(),
          history,
          h('div', { class: 'card note-card' }, h('h3', null, t('lvl.noteTitle')), h('p', null, t('lvl.note')), h('p', null, t('lvl.note2'))),
        ],
        [button(t('common.done'), resolve)],
      ),
    );
  });
}
