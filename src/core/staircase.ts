import { clamp } from './timing';

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;

/**
 * 3-up / 1-down staircase on a continuous difficulty level (1..10).
 * Three successes in a row make it harder, one failure makes it easier,
 * which settles near 80% success.
 * With fastStart, every success raises the level until the first failure,
 * so a short test can reach a strong player's level quickly.
 */
export class Staircase {
  level: number;
  private streak = 0;
  private coarse: boolean;
  readonly history: number[] = [];

  constructor(
    start: number,
    private readonly step = 0.25,
    fastStart = false,
    private readonly upAfter = 3,
  ) {
    this.level = clamp(start, MIN_LEVEL, MAX_LEVEL);
    this.coarse = fastStart;
  }

  /** Record a trial outcome; returns the level to use for the next trial. */
  record(correct: boolean): number {
    this.history.push(this.level);
    if (correct) {
      this.streak += 1;
      if (this.coarse || this.streak >= this.upAfter) {
        this.streak = 0;
        this.level = clamp(this.level + this.step, MIN_LEVEL, MAX_LEVEL);
      }
    } else {
      this.coarse = false;
      this.streak = 0;
      this.level = clamp(this.level - this.step, MIN_LEVEL, MAX_LEVEL);
    }
    return this.level;
  }

  /** How far along difficulty is, 0 at level 1 and 1 at level 10. */
  get k(): number {
    return (this.level - MIN_LEVEL) / (MAX_LEVEL - MIN_LEVEL);
  }
}

let latest: Staircase | null = null;

/** The staircase every game should use for a given mode, so levels are comparable. */
export function staircaseFor(mode: 'tutorial' | 'train' | 'test', startLevel: number): Staircase {
  if (mode === 'tutorial') latest = new Staircase(startLevel, 0);
  else if (mode === 'test') latest = new Staircase(startLevel, 0.5, true);
  else latest = new Staircase(startLevel, 0.25);
  return latest;
}

/**
 * The staircase made by the most recent staircaseFor() call, handed over once.
 * The runner takes it right after creating a game so it can show the level in the HUD.
 */
export function takeLatestStaircase(): Staircase | null {
  const s = latest;
  latest = null;
  return s;
}
