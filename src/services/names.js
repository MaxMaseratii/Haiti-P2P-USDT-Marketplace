// Compare names the way a human would: ignore case, accents, order, punctuation.
const tokens = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort();

export const namesMatch = (a, b) => {
  const x = tokens(a), y = tokens(b);
  if (x.length > 0 && x.length === y.length && x.every((t, i) => t === y[i])) return true;
  // Haitian IDs often list two or three given names, and people write only some of them.
  // Same person if every word of the shorter name (at least 2 words) is in the longer one.
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length >= 2 && s.length < l.length && l.length <= s.length + 2 && s.every((w) => l.includes(w));
};
export const normName = (s) => tokens(s).join(' ');
