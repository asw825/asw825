import { state } from '../core/storage';
import { primeVoice } from './voice';

let audio: AudioContext | null = null;

/** Must be called from a tap handler once, so browsers allow sound. */
export function unlockAudio(): void {
  primeVoice();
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

interface NativeHaptics {
  impact(opts: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
}
/** Present only inside the store app (Capacitor with the Haptics plugin); gives iOS its haptics. */
const nativeHaptics = (): NativeHaptics | undefined =>
  (window as unknown as { Capacitor?: { Plugins?: { Haptics?: NativeHaptics } } }).Capacitor?.Plugins?.Haptics;

function buzz(pattern: number | number[], strong = false): void {
  try {
    const native = nativeHaptics();
    if (native) void native.impact({ style: strong ? 'MEDIUM' : 'LIGHT' }).catch(() => {});
    else navigator.vibrate?.(pattern); // web: not available on iOS Safari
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
    buzz([30, 40, 30], true);
  },
  tick(): void {
    beep(520, 50, 0.05);
  },
};
export type Fx = typeof fx;
