import { stubScreen } from './_stub';

export type HomeAction = 'train' | 'test' | 'level' | 'settings';

/** Home: current tier and index, start training, level test (badge when due), level details, settings. */
export async function home(root: HTMLElement): Promise<HomeAction> {
  await stubScreen(root, 'home');
  return 'train';
}
