import type { GameDef } from '../games/types';
import type { SessionKind } from '../core/storage';
import { stubScreen } from './_stub';

/**
 * First time a game is played: its steps (def.tutorialKeys), then 3 slow practice
 * trials with runGame in 'tutorial' mode, then an "I'm ready" button.
 */
export async function tutorial(root: HTMLElement, def: GameDef): Promise<void> {
  await stubScreen(root, `tutorial ${def.id}`);
}

/** Short "next up" card before each round: game name, round i of n, one-line reminder. */
export async function gameIntro(
  root: HTMLElement,
  def: GameDef,
  index: number,
  total: number,
  kind: SessionKind,
): Promise<void> {
  await stubScreen(root, `intro ${def.id} ${index + 1}/${total} ${kind}`);
}
