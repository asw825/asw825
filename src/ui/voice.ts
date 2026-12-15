import '../i18n/voice';
import { state } from '../core/storage';
import { getLang, t, type Lang } from '../i18n';

/**
 * Spoken coach calls, using the device's built-in speech (no audio files).
 * Speech starts some tens to hundreds of ms after it is asked for, depending on the device,
 * so a call only supports the visual cue: reaction time is always measured from what is drawn.
 * Silent when sound is off or the device has no speech (e.g. Android's in-app web view).
 */
const LOCALE: Record<Lang, string> = { en: 'en-US', ko: 'ko-KR', ru: 'ru-RU' };

function synth(): SpeechSynthesis | null {
  try {
    return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined' ? window.speechSynthesis : null;
  } catch {
    return null;
  }
}

let primed = false;
/** Call from a tap handler once: some browsers only allow speech that was first started by a touch. */
export function primeVoice(): void {
  const s = synth();
  if (primed || !s) return;
  primed = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    s.speak(u);
  } catch {
    // speech is optional
  }
}

/**
 * Say a short phrase in the app's language.
 * interrupt: cut off whatever is being said (for calls that must be on time).
 * Without it the phrase is dropped if something is still being said.
 */
export function speak(text: string, interrupt = false): void {
  const s = synth();
  if (!state.sound || !s || !text) return;
  try {
    if (s.speaking || s.pending) {
      if (!interrupt) return;
      s.cancel();
    }
    const lang = getLang();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LOCALE[lang];
    const voice = s.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang));
    if (voice) u.voice = voice;
    u.rate = 1.15;
    s.speak(u);
  } catch {
    // speech is optional
  }
}

let lastCheer = 0;
/** A short word of encouragement; never the same one twice in a row. */
export function cheer(): void {
  let n = 1 + Math.floor(Math.random() * 4);
  if (n === lastCheer) n = (n % 4) + 1;
  lastCheer = n;
  speak(t(`voice.cheer.${n}`));
}
