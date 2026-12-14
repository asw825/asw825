import { button, mount, screen, h } from '../ui/dom';

// STUB helper: a screen with a title and one button. Removed once real screens exist.
export const stubScreen = (root: HTMLElement, title: string) =>
  new Promise<void>((resolve) => {
    mount(root, screen([h('h1', { class: 'title' }, title)], [button('OK', resolve)]));
  });
