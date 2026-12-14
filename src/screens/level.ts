import type { Levels } from '../core/level';
import { stubScreen } from './_stub';

/**
 * Explains the level test before it starts (3 games, about 3 minutes).
 * The first (placement) test cannot be cancelled. Resolves false if the player backs out.
 */
export async function testIntro(root: HTMLElement, first: boolean): Promise<boolean> {
  await stubScreen(root, `testIntro ${first}`);
  return true;
}

/**
 * "Where am I": tier, Reaction Index, points to next tier, per-game level bars,
 * history of tests. When `before` is given (right after a test), also shows the change.
 */
export async function levelScreen(root: HTMLElement, before?: { index: number; levels: Levels }): Promise<void> {
  await stubScreen(root, `level ${before?.index ?? ''}`);
}
