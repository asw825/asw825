import './styles.css';
import './i18n/common';
import './i18n/games';
import './i18n/gamesA';
import './i18n/gamesB';
import './i18n/boxing';
import './i18n/wrestling';
import './i18n/screens';

import { applyExam, examAvailable } from './core/exam';
import { reactionIndex } from './core/level';
import { bestRt, save, state, strip, type SessionKind } from './core/storage';
import { clamp } from './core/timing';
import { ALL_GAMES, PACK_GAMES, gameById } from './games';
import { sessionGames, testGames } from './games/session';
import { runGame } from './games/runner';
import type { GameConfig, GameDef, GameId, GameResult } from './games/types';
import { detectLang, setLang } from './i18n';
import { animals } from './screens/animals';
import { calendar } from './screens/calendar';
import { calibration } from './screens/calibration';
import { home } from './screens/home';
import { levelScreen, testIntro } from './screens/level';
import { onboarding } from './screens/onboarding';
import { packs } from './screens/packs';
import { practice } from './screens/practice';
import { results } from './screens/results';
import { settings } from './screens/settings';
import { gameIntro, tutorial } from './screens/tutorial';
import { warmup } from './screens/warmup';

const root = document.getElementById('app')!;

/** Round lengths. Games whose single trial takes many seconds get a little longer so a round still holds a few trials. */
const SLOW_GAMES: readonly GameId[] = ['track3', 'numberHunt', 'sideFlash'];
const isSlow = (def: GameDef) => SLOW_GAMES.includes(def.id);
const isPack = (def: GameDef) => PACK_GAMES.includes(def);
const trainMs = (def: GameDef) => (isSlow(def) || isPack(def) ? 40_000 : 30_000);
const testMs = (def: GameDef) => (isSlow(def) ? 60_000 : 45_000);
const DEFAULT_LEVEL = 3;

function roundConfig(def: GameDef, kind: SessionKind): GameConfig {
  const known = state.trainLevels[def.id] ?? state.levels[def.id];
  if (kind === 'test')
    // Start a little below where training has got to, so the test climbs to the real level.
    return { mode: 'test', durationMs: testMs(def), startLevel: Math.max(DEFAULT_LEVEL, (known ?? DEFAULT_LEVEL) - 1) };
  return {
    mode: 'train',
    durationMs: trainMs(def),
    startLevel: clamp((known ?? DEFAULT_LEVEL) - 0.5, 1, 10),
    strobe: state.strobe && !!def.supportsStrobe,
  };
}

/** Plays each of the given games once. Returns null if the player quit part-way. */
async function playGames(kind: SessionKind, defs: readonly GameDef[]): Promise<GameResult[] | null> {
  const out: GameResult[] = [];
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i];
    if (!state.tutorialsSeen.includes(def.id)) {
      await tutorial(root, def);
      state.tutorialsSeen.push(def.id);
      save();
    }
    await gameIntro(root, def, i, defs.length, kind);
    const res = await runGame(root, def, roundConfig(def, kind));
    if (!res) return null;
    out.push(res);
  }
  return out;
}

async function doWarmup(): Promise<void> {
  await warmup(root, { skippable: true });
  state.warmupsDone += 1;
  save();
}

/** A full session (three games chosen for the player), or a single practice game. */
async function trainSession(only?: GameId): Promise<void> {
  const defs = only ? [gameById(only)] : sessionGames();
  if (!only) await doWarmup();
  const previousBest = Object.fromEntries(ALL_GAMES.map((g) => [g.id, bestRt(g.id)])) as Record<GameId, number | null>;
  const res = await playGames('train', defs);
  if (!res) return;
  for (const r of res) state.trainLevels[r.gameId] = r.levelReached;
  state.history.push({ at: Date.now(), kind: 'train', results: res.map(strip) });
  save();
  await results(root, { results: res, previousBest });
}

async function testSession(first: boolean): Promise<void> {
  const defs = testGames(first);
  if (!(await testIntro(root, first, defs.length))) return;
  // The weekly attempt is spent the moment the exam starts (saved now, so closing the app counts too).
  // The placement exam is exempt: it has to be finished before the app can be used.
  if (!first) {
    state.examStartedAt = Date.now();
    save();
  }
  await doWarmup();
  const res = await playGames('test', defs);
  if (!res) return;
  const before = { index: reactionIndex(state.levels), levels: { ...state.levels }, tier: state.tier };
  for (const r of res) {
    state.levels[r.gameId] = r.levelReached;
    state.trainLevels[r.gameId] = r.levelReached;
  }
  const index = reactionIndex(state.levels);
  const outcome = applyExam(index);
  state.history.push({ at: Date.now(), kind: 'test', results: res.map(strip), index, tier: outcome.tier, placement: outcome.kind === 'placed' || undefined });
  save();
  await levelScreen(root, first ? undefined : before, outcome);
}

/**
 * Direct entry for testing: "?start=packs" or "#packs" in the address, or
 * <meta name="rt-start" content="packs"> in the page, opens the sport packs at once,
 * without onboarding or the placement exam. Back leaves it for the normal flow.
 */
function startTarget(): string | null {
  try {
    return (
      new URLSearchParams(location.search).get('start') ||
      location.hash.replace(/^#/, '') ||
      document.querySelector('meta[name="rt-start"]')?.getAttribute('content') ||
      null
    );
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  setLang(state.lang ?? detectLang());

  if (startTarget() === 'packs') {
    for (;;) {
      const id = await packs(root);
      if (!id) break;
      await trainSession(id);
    }
  }

  if (!state.onboarded) {
    await onboarding(root);
    state.baselineMs = await calibration(root);
    state.onboarded = true;
    save();
  }
  // Placement: until a first test is completed, home is not reachable.
  while (Object.keys(state.levels).length === 0) await testSession(true);

  for (;;) {
    const action = await home(root);
    if (action === 'train') await trainSession();
    else if (action === 'test') {
      if (examAvailable()) await testSession(false);
    } else if (action === 'calendar') await calendar(root);
    else if (action === 'level') await levelScreen(root);
    else if (action === 'animals') await animals(root);
    else if (action === 'packs') {
      const id = await packs(root);
      if (id) await trainSession(id);
    } else if (action === 'practice') {
      const id = await practice(root);
      if (id) await trainSession(id);
    }
    else await settings(root);
  }
}

// Offline support when served from a normal host (not available inside sandboxed frames).
if ('serviceWorker' in navigator && window.top === window.self && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

void main();
