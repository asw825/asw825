import type { GameId } from '../games/types';

/**
 * Practice: list of every game (name, one-line description, current level if any).
 * Tapping one resolves with its id; Back resolves null.
 * A practice round does not change the official level.
 */
export async function practice(_root: HTMLElement): Promise<GameId | null> {
  return null; // STUB
}
