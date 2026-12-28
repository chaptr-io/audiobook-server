const CHAR_MAP: Record<string, string> = {
  a: 'å',
  b: 'ƀ',
  c: 'ç',
  d: 'ð',
  e: 'é',
  f: 'ƒ',
  g: 'ĝ',
  h: 'ĥ',
  i: 'î',
  j: 'ĵ',
  k: 'ķ',
  l: 'ł',
  m: 'ɱ',
  n: 'ñ',
  o: 'ø',
  p: 'þ',
  q: 'ǫ',
  r: 'ŕ',
  s: 'š',
  t: 'ţ',
  u: 'ü',
  v: 'ṽ',
  w: 'ŵ',
  x: 'ẋ',
  y: 'ý',
  z: 'ž',
  A: 'Å',
  B: 'Ɓ',
  C: 'Ç',
  D: 'Ð',
  E: 'É',
  F: 'Ƒ',
  G: 'Ĝ',
  H: 'Ĥ',
  I: 'Î',
  J: 'Ĵ',
  K: 'Ķ',
  L: 'Ł',
  M: 'Ɱ',
  N: 'Ñ',
  O: 'Ø',
  P: 'Þ',
  Q: 'Ǫ',
  R: 'Ŕ',
  S: 'Š',
  T: 'Ţ',
  U: 'Ü',
  V: 'Ṽ',
  W: 'Ŵ',
  X: 'Ẋ',
  Y: 'Ý',
  Z: 'Ž',
};

const INTERPOLATION_RE = /(\{\{[^}]+\}\}|<[^>]+>)/g;

/**
 * Transforms an English UI string into an accented, ~30% expanded pseudo-localized
 * string while preserving `{{interpolation}}` placeholders and inline tags.
 */
export function pseudoLocalize(input: string): string {
  if (!input) return input;
  const parts = input.split(INTERPOLATION_RE);
  let letterCount = 0;
  const transformed = parts
    .map((part) => {
      if (INTERPOLATION_RE.test(part)) {
        INTERPOLATION_RE.lastIndex = 0;
        return part;
      }
      INTERPOLATION_RE.lastIndex = 0;
      let out = '';
      for (const ch of part) {
        const mapped = CHAR_MAP[ch];
        if (mapped) {
          out += mapped;
          letterCount += 1;
        } else {
          out += ch;
        }
      }
      return out;
    })
    .join('');

  const padLen = Math.max(1, Math.min(8, Math.ceil(letterCount * 0.25)));
  const pad = '~'.repeat(padLen);
  return `[!! ${transformed} ${pad}!!]`;
}
