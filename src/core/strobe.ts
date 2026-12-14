/**
 * Strobe option: the target fades out and back about twice a second, so the player
 * has to act on less visual information. Only the target fades, never the screen,
 * and the rate stays under 3 per second (photosensitivity safety).
 */
const PERIOD_MS = 520;
const HIDDEN_SHARE = 0.4;
const FADE_MS = 70;

/** Alpha multiplier (0..1) for a strobed target at game time t. */
export function strobeAlpha(t: number): number {
  const phase = t % PERIOD_MS;
  const hiddenMs = PERIOD_MS * HIDDEN_SHARE;
  const visibleMs = PERIOD_MS - hiddenMs;
  if (phase < visibleMs - FADE_MS) return 1;
  if (phase < visibleMs) return (visibleMs - phase) / FADE_MS; // fading out
  if (phase < PERIOD_MS - FADE_MS) return 0;
  return 1 - (PERIOD_MS - phase) / FADE_MS; // fading in
}
