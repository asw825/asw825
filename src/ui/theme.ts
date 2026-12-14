/** Colours shared by canvas drawing; CSS uses the same values as custom properties. */
export const theme = {
  bg: '#0b0f14',
  panel: '#141b24',
  line: '#253142',
  text: '#e8eef5',
  dim: '#8a98ab',
  go: '#b6f23c', // lime: tap this
  stop: '#ff4d5e', // red: do not tap / miss
  warn: '#ffc23d',
  accent2: '#4db8ff',
} as const;

export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans KR", sans-serif';
