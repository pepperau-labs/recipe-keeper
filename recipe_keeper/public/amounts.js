// The Markdown line is authoritative. Derive quantities each time it changes.
const fractions = {
  '¼': [1, 4],
  '½': [1, 2],
  '¾': [3, 4],
  '⅐': [1, 7],
  '⅑': [1, 9],
  '⅒': [1, 10],
  '⅓': [1, 3],
  '⅔': [2, 3],
  '⅕': [1, 5],
  '⅖': [2, 5],
  '⅗': [3, 5],
  '⅘': [4, 5],
  '⅙': [1, 6],
  '⅚': [5, 6],
  '⅛': [1, 8],
  '⅜': [3, 8],
  '⅝': [5, 8],
  '⅞': [7, 8],
};
const glyphs = new Map(Object.entries(fractions).map(([key, pair]) => [pair.join('/'), key]));
const units =
  /^(?:kg|mg|g|grams?|kilograms?|ml|l|lit(?:er|re)s?|tsp|tbsp|teaspoons?|tablespoons?|cups?|oz|ounces?|lbs?|pounds?|pints?|quarts?|gallons?|cloves?|cans?|tins?|pinches|pinch|bunch(?:es)?|slices?|packets?)(?=\s|$)/i;
const numberPattern =
  /^(?:(?:(\d{1,6})[ -])?(\d{1,4})[\/⁄](\d{1,4})|(\d{0,6})\s*([¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])|(\d{0,6})\.(\d{1,4})|(\d{1,6}))/;

function rational(numerator, denominator) {
  let a = numerator,
    b = denominator;
  while (b) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

function prefix(value) {
  const match = value.match(numberPattern);
  if (!match) return null;
  const [token, whole, top, bottom, base, glyph, integer, digits, count] = match;
  let n, d;
  if (bottom) {
    n = Number(whole || 0) * Number(bottom) + Number(top);
    d = Number(bottom);
  } else if (glyph) {
    [n, d] = fractions[glyph];
    n += Number(base) * d;
  } else if (digits) {
    d = 10 ** digits.length;
    n = Number(integer + digits);
  } else {
    n = Number(count);
    d = 1;
  }
  if (!d || !n) return null;
  return { amount: rational(n, d), rest: value.slice(token.length) };
}

export function parseIngredient(raw) {
  const plain = { raw, quantity: null, upper: null, unit: null, description: raw };
  const first = prefix(raw);
  if (!first || raw.includes('[?]')) return plain;
  let rest = first.rest;
  let upper = null;
  const separator = rest.match(/^(?:\s*[-–—]\s*|\s+to\s+)/i);
  if (separator) {
    const end = prefix(rest.slice(separator[0].length));
    if (!end) return plain;
    upper = end.amount;
    rest = end.rest;
  }
  const tail = rest.trimStart();
  const unit = tail.match(units)?.[0] ?? null;
  // Avoid resizing percentages, dimensions and ambiguous number formats.
  if (
    !tail ||
    (!/^\s/.test(rest) && !unit) ||
    /^(?:[%°/⁄.,]|\d|[x×]\s*\d|(?:cm|mm|inch(?:es)?|minutes?|hours?)\b)/i.test(tail)
  )
    return plain;
  return {
    raw,
    quantity: first.amount,
    upper,
    unit,
    description: tail.slice(unit?.length ?? 0).trimStart(),
  };
}

function display(amount, target, original) {
  // Target and original are integer quarter-units. Always scale from the original.
  const { numerator: n, denominator: d } = rational(
    amount.numerator * target,
    amount.denominator * original,
  );
  const whole = Math.floor(n / d);
  if (n % d === 0) return String(whole);
  const part = (n % d) + '/' + d;
  if (glyphs.has(part)) return (whole || '') + glyphs.get(part);
  if (1000 % d === 0) return String(n / d);
  return (whole ? whole + ' ' : '') + part;
}

export function scaleIngredient(item, target, original) {
  if (!item.quantity || target === original) return item.raw;
  const amount = display(item.quantity, target, original);
  const range = item.upper ? '–' + display(item.upper, target, original) : '';
  const rest = [item.unit, item.description].filter(Boolean).join(' ');
  const last = item.upper ?? item.quantity;
  const plural = last.numerator * target > last.denominator * original;
  const adjusted = rest.replace(
    /^(cup|tablespoon|teaspoon|ounce|pound|pint|gram|kilogram|litre|liter|clove|can|egg|lemon|onion|lime|carrot|apple|banana|tin|packet|slice)s?\b(?=$|,| of | )/i,
    (word, stem) => {
      // Avoid changing nouns used as adjectives, such as "egg whites".
      if (!item.unit && rest.length > word.length && rest[word.length] !== ',') return word;
      return stem + (plural ? 's' : '');
    },
  );
  return amount + range + ' ' + adjusted;
}
