import { stubScreen } from './_stub';

/**
 * Device baseline: 10 simple taps on a circle that appears after a random delay.
 * Returns the median reaction time in ms (null if it could not be measured).
 * The caller stores it in state.baselineMs.
 */
export async function calibration(root: HTMLElement): Promise<number | null> {
  await stubScreen(root, 'calibration');
  return null;
}
