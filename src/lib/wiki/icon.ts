const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Returns the value only if it is exactly one emoji grapheme, otherwise null. */
export function normalizeIcon(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  const segments = [...segmenter.segment(value)];
  return segments.length === 1 && EMOJI.test(value) ? value : null;
}
