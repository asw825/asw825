import { stubScreen } from './_stub';

/** Language, sound, handedness, replay tutorials, redo calibration, reset data, about/evidence note. */
export async function settings(root: HTMLElement): Promise<void> {
  await stubScreen(root, 'settings');
}
