import { state } from '../core/storage';

let audio: AudioContext | null = null;

/** Must be called from a tap handler once, so browsers allow sound. */
export function unlockAudio(): void {
  if (audio) {
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    return;
  }
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) audio = new Ctor();
  } catch {
    audio = null;
  }
}

function beep(freq: number, ms: number, gain = 0.08): void {
  if (!state.sound || !audio || audio.state !== 'running') return;
  try {
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000);
    osc.connect(g).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + ms / 1000);
  } catch {
    // sound is optional
  }
}

function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern); // not available on iOS Safari
  } catch {
    // optional
  }
}

export const fx = {
  hit(): void {
    beep(880, 70);
    buzz(12);
  },
  miss(): void {
    beep(180, 160, 0.1);
    buzz([30, 40, 30]);
  },
  tick(): void {
    beep(520, 50, 0.05);
  },
};
export type Fx = typeof fx;
