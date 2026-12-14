import { stubScreen } from './_stub';

/**
 * First run: language → safety notice → handedness and optional age band.
 * Writes the choices to state (lang, safetyAccepted, hand, ageBand), calls setLang and save().
 */
export async function onboarding(root: HTMLElement): Promise<void> {
  await stubScreen(root, 'onboarding');
}
