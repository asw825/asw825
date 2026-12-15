import { tierOf, type Tier } from './level';
import { state, type SessionRecord } from './storage';

/**
 * Weekly exam rules.
 * - One exam per calendar week (Monday 00:00 local time to the next Monday).
 * - Starting the exam uses up the week's attempt. Leaving part-way changes nothing
 *   (no tier change, no strike) but the exam stays closed until next week.
 * - Only the exam changes the official tier (state.tier); training and practice never do.
 * - Scoring above the current tier promotes straight to the tier earned.
 * - Scoring below it is a strike; two exams in a row below the tier drop it by one.
 *   A skipped week is not a strike.
 */
export const STRIKES_TO_DEMOTE = 2;
const DAY_MS = 86_400_000;

/** Local midnight at the start of the day containing ts. */
export function dayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Local midnight of the Monday that starts the week containing ts. */
export function weekStart(ts: number): number {
  const d = new Date(dayStart(ts));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** Start of the following week (the next Monday, local midnight). */
export function nextWeekStart(ts: number): number {
  const d = new Date(weekStart(ts));
  d.setDate(d.getDate() + 7);
  return d.getTime();
}

const exams = (): SessionRecord[] => state.history.filter((s) => s.kind === 'test');

/** True if no exam has been started or taken yet in the current week. */
export function examAvailable(now = Date.now()): boolean {
  const from = weekStart(now);
  const to = nextWeekStart(now);
  const inWeek = (at: number) => at >= from && at < to;
  if (state.examStartedAt != null && inWeek(state.examStartedAt)) return false;
  return !exams().some((s) => inWeek(s.at));
}

/** Whole days until the next exam opens (0 if one is available now). */
export function daysUntilExam(now = Date.now()): number {
  return examAvailable(now) ? 0 : Math.max(1, Math.ceil((nextWeekStart(now) - now) / DAY_MS));
}

export type ExamOutcome =
  | { kind: 'placed'; tier: Tier }
  | { kind: 'promoted'; from: Tier; tier: Tier }
  | { kind: 'held'; tier: Tier }
  /** Scored below the tier once: the tier is kept, one more such exam drops it. */
  | { kind: 'warning'; tier: Tier }
  | { kind: 'demoted'; from: Tier; tier: Tier };

/** Apply an exam's Reaction Index to the official tier. Mutates state (caller saves). */
export function applyExam(index: number): ExamOutcome {
  const earned = tierOf(index);
  const current = state.tier;
  if (current == null) {
    state.tier = earned;
    state.strikes = 0;
    return { kind: 'placed', tier: earned };
  }
  if (earned > current) {
    state.tier = earned;
    state.strikes = 0;
    return { kind: 'promoted', from: current, tier: earned };
  }
  if (earned === current) {
    state.strikes = 0;
    return { kind: 'held', tier: current };
  }
  state.strikes += 1;
  if (state.strikes < STRIKES_TO_DEMOTE) return { kind: 'warning', tier: current };
  const lowered = Math.max(1, current - 1) as Tier;
  state.tier = lowered;
  state.strikes = 0;
  return { kind: 'demoted', from: current, tier: lowered };
}

/** Sessions grouped by local day (key = dayStart timestamp), oldest first within a day. */
export function sessionsByDay(): Map<number, SessionRecord[]> {
  const map = new Map<number, SessionRecord[]>();
  for (const s of state.history) {
    const k = dayStart(s.at);
    const list = map.get(k);
    if (list) list.push(s);
    else map.set(k, [s]);
  }
  return map;
}

/**
 * Days in a row with at least one session, ending today, or ending yesterday
 * if nothing has been done yet today (so the streak is not shown as lost mid-day).
 */
export function streakDays(now = Date.now()): number {
  const days = sessionsByDay();
  const cursor = new Date(dayStart(now));
  if (!days.has(cursor.getTime())) cursor.setDate(cursor.getDate() - 1);
  let n = 0;
  while (days.has(cursor.getTime())) {
    n += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}
