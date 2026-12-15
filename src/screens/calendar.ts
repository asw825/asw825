import './screens.css';
import '../i18n/exam';
import { dayStart, sessionsByDay, streakDays } from '../core/exam';
import { tierKey } from '../core/level';
import { state, type SessionRecord } from '../core/storage';
import { fmtMs, fmtNum, getLang, t, tn } from '../i18n';
import { button, h, mount, screen } from '../ui/dom';

const monthIndex = (y: number, m: number) => y * 12 + m;

/** The exam taken on a day (the latest one), or null. */
const examOf = (list: SessionRecord[] | undefined) => (list ? [...list].reverse().find((s) => s.kind === 'test') ?? null : null);

/**
 * Month calendar of the player's records: a dot on days with training, the Reaction
 * Index on exam days; tapping a day shows that day's sessions. Back resolves.
 */
export function calendar(root: HTMLElement): Promise<void> {
  return new Promise<void>((resolve) => {
    const days = sessionsByDay();
    const now = Date.now();
    const today = dayStart(now);
    const todayDate = new Date(today);
    const nowIdx = monthIndex(todayDate.getFullYear(), todayDate.getMonth());
    let minIdx = nowIdx;
    for (const k of days.keys()) {
      const d = new Date(k);
      minIdx = Math.min(minIdx, monthIndex(d.getFullYear(), d.getMonth()));
    }
    const firstExamAt = state.history.find((s) => s.kind === 'test')?.at;

    let view = nowIdx;
    let selected: number | null = days.has(today) ? today : null;

    const lang = getLang();
    const title = h('h2', { class: 'cal-month', 'aria-live': 'polite' });
    const prev = h('button', { class: 'cal-nav', type: 'button', 'aria-label': t('cld.prev'), onclick: () => go(-1) }, '‹');
    const next = h('button', { class: 'cal-nav', type: 'button', 'aria-label': t('cld.next'), onclick: () => go(1) }, '›');
    const grid = h('div', { class: 'cal-grid' });
    const summary = h('div', { class: 'stack', style: { gap: '2px' } });
    const details = h('div', { class: 'card stack cal-details' });

    // Weekday names from a known Monday (5 Jan 2026), so the row starts on Monday like the exam weeks.
    const weekdays = h(
      'div',
      { class: 'cal-grid cal-week', 'aria-hidden': 'true' },
      Array.from({ length: 7 }, (_, i) => h('span', null, new Date(2026, 0, 5 + i).toLocaleDateString(lang, { weekday: 'short' }))),
    );

    function go(step: number): void {
      const target = view + step;
      if (target < minIdx || target > nowIdx) return;
      view = target;
      selected = null;
      render();
    }

    function select(key: number): void {
      selected = key;
      render();
      details.scrollIntoView({ block: 'nearest' });
    }

    function cell(date: Date): HTMLElement {
      const key = dayStart(date.getTime());
      const list = days.get(key);
      const exam = examOf(list);
      const trained = !!list?.some((s) => s.kind === 'train');
      const future = key > today;
      const cls = ['cal-day', key === today ? 'is-today' : '', key === selected ? 'is-selected' : '', future ? 'is-future' : '', list ? 'has-records' : '']
        .filter(Boolean)
        .join(' ');
      const label = [
        date.toLocaleDateString(lang, { weekday: 'long', month: 'long', day: 'numeric' }),
        trained ? t('cld.aria.trained') : null,
        exam?.index != null ? t('cld.aria.exam', { n: exam.index }) : null,
      ]
        .filter(Boolean)
        .join(', ');
      return h(
        'button',
        { class: cls, type: 'button', disabled: future, 'aria-label': label, 'aria-pressed': key === selected ? 'true' : 'false', onclick: () => select(key) },
        h('span', { class: 'cal-num' }, String(date.getDate())),
        exam && exam.index != null ? h('span', { class: 'cal-pill' }, fmtNum(exam.index)) : trained ? h('span', { class: 'cal-mark' }) : null,
        exam && trained ? h('span', { class: 'cal-mark cal-mark-corner' }) : null,
      );
    }

    function sessionBlock(s: SessionRecord): HTMLElement {
      const time = new Date(s.at).toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' });
      const isExam = s.kind === 'test';
      const name = isExam ? t((s.placement ?? firstExamAt === s.at) ? 'cld.placement' : 'cld.exam') : t(s.results.length === 1 ? 'cld.practice' : 'cld.train');
      return h(
        'div',
        { class: 'cal-sess' },
        h('div', { class: 'row between' }, h('h3', { class: 'cal-sess-title' }, name), h('span', { class: 'small' }, time)),
        isExam && s.index != null
          ? h('div', { class: 'cal-sess-index' }, h('strong', null, t('cld.index', { n: fmtNum(s.index) })), s.tier != null ? h('span', { class: 'small' }, t(tierKey(s.tier))) : null)
          : null,
        h(
          'ul',
          { class: 'cal-res' },
          s.results.map((r) =>
            h(
              'li',
              null,
              h('span', { class: 'cal-res-name' }, t(`game.${r.gameId}.name`)),
              h('span', { class: 'cal-res-val' }, fmtMs(r.medianRtMs), h('span', { class: 'small' }, ` · ${t('prac.lv', { n: fmtNum(r.levelReached, 1) })}`)),
            ),
          ),
        ),
      );
    }

    function render(): void {
      const y = Math.floor(view / 12);
      const m = view % 12;
      const name = new Date(y, m, 1).toLocaleDateString(lang, { month: 'long', year: 'numeric' });
      title.textContent = name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
      prev.disabled = view <= minIdx;
      next.disabled = view >= nowIdx;

      const offset = (new Date(y, m, 1).getDay() + 6) % 7;
      const count = new Date(y, m + 1, 0).getDate();
      const cells: HTMLElement[] = Array.from({ length: offset }, () => h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
      let trainDays = 0;
      for (let d = 1; d <= count; d++) {
        const date = new Date(y, m, d);
        if (days.get(dayStart(date.getTime()))?.some((s) => s.kind === 'train')) trainDays++;
        cells.push(cell(date));
      }
      grid.replaceChildren(...cells);

      const streak = view === nowIdx ? streakDays(now) : 0;
      summary.replaceChildren(
        h('p', { class: 'cal-sum' }, tn('cld.month', trainDays)),
        streak >= 1 ? h('p', { class: 'cal-sum' }, tn('home.streak', streak)) : '',
      );

      const list = selected != null ? days.get(selected) : undefined;
      if (selected == null) details.replaceChildren(h('p', { class: 'small', style: { margin: 0 } }, t('cld.pick')));
      else
        details.replaceChildren(
          h('h2', { class: 'sec-title' }, new Date(selected).toLocaleDateString(lang, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })),
          ...(list ? list.map(sessionBlock) : [h('p', { class: 'small', style: { margin: 0 } }, t('cld.none'))]),
        );
    }

    render();
    mount(
      root,
      screen(
        [
          h('h1', { class: 'title' }, t('cld.title')),
          h(
            'div',
            { class: 'card cal-card' },
            h('div', { class: 'cal-head' }, prev, title, next),
            weekdays,
            grid,
            h(
              'div',
              { class: 'cal-legend' },
              h('span', { class: 'cal-key' }, h('span', { class: 'cal-mark' }), t('cld.legend.dot')),
              h('span', { class: 'cal-key' }, h('span', { class: 'cal-pill' }, '72'), t('cld.legend.exam')),
            ),
          ),
          summary,
          details,
        ],
        [button(t('common.back'), resolve, 'ghost')],
      ),
    );
  });
}
