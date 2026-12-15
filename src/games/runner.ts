import { takeLatestStaircase } from '../core/staircase';
import { t } from '../i18n';
import { button, h, mount, wait } from '../ui/dom';
import { fx, unlockAudio } from '../ui/feedback';
import { theme } from '../ui/theme';
import type { GameConfig, GameDef, GameResult } from './types';

const MAX_DT = 50;

/**
 * Runs one round of a game full-screen inside root.
 * Resolves with the result, or null if the player quit.
 */
export function runGame(root: HTMLElement, def: GameDef, cfg: GameConfig): Promise<GameResult | null> {
  return new Promise((resolve) => {
    const hudHits = h('span', { class: 'hud-hits' });
    const hudLevel = h('span', { class: 'hud-level' });
    const hudLeft = h('div', { class: 'hud-left' }, hudHits, hudLevel);
    const levelUp = h('div', { class: 'level-up', 'aria-live': 'polite' });
    const hudTime = h('div', { class: 'hud-time' });
    const quitBtn = h('button', { class: 'hud-quit', type: 'button', 'aria-label': t('common.quit') }, '✕');
    const canvas = h('canvas', { class: 'game-canvas' });
    const overlay = h('div', { class: 'game-overlay' });
    const stage = h('div', { class: 'game-stage' }, canvas, levelUp, overlay);
    mount(root, h('section', { class: 'game' }, h('div', { class: 'hud' }, hudLeft, hudTime, quitBtn), stage));

    const rect = stage.getBoundingClientRect();
    const width = Math.max(200, Math.round(rect.width));
    const height = Math.max(200, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);

    takeLatestStaircase(); // drop any stale one
    const game = def.create({ width, height, rng: Math.random, fx }, cfg);
    // Level display: whole levels only, hidden in tutorials (the level is fixed there).
    const stair = cfg.mode === 'tutorial' ? null : takeLatestStaircase();
    let shownLevel = stair ? Math.floor(stair.level) : 0;
    let levelUpTimer = 0;
    const syncLevel = () => {
      if (!stair) return;
      const lv = Math.floor(stair.level);
      if (lv === shownLevel && hudLevel.textContent) return;
      const rose = lv > shownLevel;
      shownLevel = lv;
      hudLevel.textContent = t('runner.level', { n: lv });
      if (!rose) return;
      levelUp.replaceChildren(h('span', { class: 'level-up-label' }, t('runner.levelUp')), h('span', { class: 'level-up-num' }, t('runner.level', { n: lv })));
      levelUp.classList.remove('is-on');
      void levelUp.offsetWidth; // restart the animation
      levelUp.classList.add('is-on');
      clearTimeout(levelUpTimer);
      levelUpTimer = window.setTimeout(() => levelUp.classList.remove('is-on'), 1300);
    };

    let raf = 0;
    let running = false;
    let ended = false;
    let elapsed = 0; // game clock: only advances while running
    let lastTs = 0;

    const draw = () => {
      ctx.fillStyle = theme.bg;
      ctx.fillRect(0, 0, width, height);
      game.render(ctx);
      hudHits.textContent = game.hudText?.() ?? '';
      syncLevel();
      hudTime.textContent =
        cfg.mode === 'tutorial' ? '' : String(Math.max(0, Math.ceil((cfg.durationMs - elapsed) / 1000)));
    };

    const finish = (quit: boolean) => {
      if (ended) return;
      ended = true;
      running = false;
      cancelAnimationFrame(raf);
      clearTimeout(levelUpTimer);
      document.removeEventListener('visibilitychange', onHide);
      resolve(quit ? null : game.result());
    };

    const frame = (ts: number) => {
      if (!running) return;
      const dt = Math.min(MAX_DT, ts - lastTs);
      lastTs = ts;
      elapsed += dt;
      game.update(elapsed, dt);
      draw();
      if (elapsed >= cfg.durationMs || game.finished?.()) {
        finish(false);
        return;
      }
      raf = requestAnimationFrame(frame);
    };

    const resume = () => {
      overlay.replaceChildren();
      overlay.classList.remove('is-open');
      running = true;
      lastTs = performance.now();
      raf = requestAnimationFrame(frame);
    };

    const pause = () => {
      if (!running) return;
      running = false;
      cancelAnimationFrame(raf);
      overlay.classList.add('is-open');
      overlay.replaceChildren(
        h(
          'div',
          { class: 'dialog' },
          h('h2', null, t('runner.quitTitle')),
          h('p', { class: 'sub' }, t('runner.quitBody')),
          button(t('runner.resume'), resume),
          button(t('common.quit'), () => finish(true), 'ghost'),
        ),
      );
    };

    const onHide = () => {
      if (document.hidden) pause();
    };
    document.addEventListener('visibilitychange', onHide);
    quitBtn.addEventListener('click', pause);

    const onPointer = (e: PointerEvent, down: boolean) => {
      e.preventDefault();
      if (!running) return;
      // Place the tap on the game clock. Some browsers report event time on a
      // different base than performance.now(); fall back when they disagree.
      const nowTs = performance.now();
      const evTs = Math.abs(e.timeStamp - nowTs) < 1000 ? e.timeStamp : nowTs;
      const tapT = Math.max(0, elapsed + (evTs - lastTs));
      const r = canvas.getBoundingClientRect();
      if (down) {
        try {
          canvas.setPointerCapture(e.pointerId); // so the lift is seen even if the finger leaves the canvas
        } catch {
          // not critical
        }
        game.pointerDown(e.clientX - r.left, e.clientY - r.top, tapT);
      } else game.pointerUp?.(e.clientX - r.left, e.clientY - r.top, tapT);
    };
    canvas.addEventListener('pointerdown', (e) => onPointer(e, true));
    canvas.addEventListener('pointerup', (e) => onPointer(e, false));

    // Countdown, then go.
    void (async () => {
      unlockAudio();
      draw();
      overlay.classList.add('is-open');
      const label = h('div', { class: 'countdown' });
      overlay.replaceChildren(h('div', { class: 'countdown-wrap' }, h('div', { class: 'sub' }, t('runner.getReady')), label));
      for (const n of ['3', '2', '1']) {
        if (ended) return;
        label.textContent = n;
        fx.tick();
        await wait(650);
      }
      if (ended) return;
      resume();
    })();
  });
}
