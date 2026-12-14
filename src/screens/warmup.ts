import { stubScreen } from './_stub';

/** Eye warm-up, about 70 seconds, no touch input. Skip is offered only when skippable. */
export async function warmup(root: HTMLElement, opts: { skippable: boolean }): Promise<void> {
  await stubScreen(root, `warmup ${opts.skippable}`);
}
