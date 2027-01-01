import assert from 'node:assert/strict';
import test from 'node:test';
import { parseIngredient, scaleIngredient } from '../public/amounts.js';
import { parsePage } from '../src/imports.js';

test('amounts are exact, with separate bounds, unit and description', () => {
  const raw = '1 1/2–2¼ cups flour, sifted';
  const item = parseIngredient(raw);
  assert.deepEqual(item, {
    raw,
    quantity: { numerator: 3, denominator: 2 },
    upper: { numerator: 9, denominator: 4 },
    unit: 'cups',
    description: 'flour, sifted',
  });
  assert.equal(scaleIngredient(item, 6, 4), '2¼–3⅜ cups flour, sifted');
  assert.equal(scaleIngredient(item, 4, 4), raw);
});

test('scaling always starts from the original exact amount', () => {
  for (const [line, expected] of [
    ['⅓ cup milk', '1 cup milk'],
    ['1/3 cup milk', '1 cup milk'],
    ['1.25kg apples', '3¾ kg apples'],
    ['1-1/2 tbsp oil', '4½ tbsp oil'],
    ['2 to 3 eggs', '6–9 eggs'],
    ['½ tsp salt', '1½ tsp salt'],
    ['2 cans (400 g each)', '6 cans (400 g each)'],
    ['1½ l water', '4½ l water'],
    ['1,000 g water', '3000 g water'],
  ])
    assert.equal(scaleIngredient(parseIngredient(line), 3, 1), expected);
  assert.equal(scaleIngredient(parseIngredient('1,000 g water'), 2, 1), '2000 g water');
  const item = parseIngredient('2 eggs');
  assert.equal(scaleIngredient(item, 1, 4), '½ egg');
  assert.equal(scaleIngredient(item, 2, 4), '1 egg');
  assert.equal(scaleIngredient(item, 4, 4), '2 eggs');
});

test('gram amounts scale to scale-friendly decimals and support common gram formats', () => {
  for (const [line, target, original, expected] of [
    ['100 g butter', 1, 3, '33.3 g butter'],
    ['0.1 g saffron', 2, 1, '0.2 g saffron'],
    ['1.25 g yeast', 3, 1, '3.75 g yeast'],
    ['3 g yeast', 1, 2, '1.5 g yeast'],
    ['250 g plain sweet biscuits, crushed', 6, 12, '125 g plain sweet biscuits, crushed'],
    ['100 g unsalted butter, melted', 3, 2, '150 g unsalted butter, melted'],
    ['100g, softened butter', 2, 1, '200 g, softened butter'],
    ['200g–300g flour', 2, 1, '400–600 g flour'],
    ['200 g - 300 g flour', 2, 1, '400–600 g flour'],
    ['200 g to 300 g flour', 1, 2, '100–150 g flour'],
  ]) {
    assert.equal(scaleIngredient(parseIngredient(line), target, original), expected, line);
  }
  const range = parseIngredient('200 g - 300 g flour');
  assert.deepEqual(
    [range.quantity, range.upper, range.unit, range.description],
    [{ numerator: 200, denominator: 1 }, { numerator: 300, denominator: 1 }, 'g', 'flour'],
  );
});

test('unquantified, ambiguous or uncertain lines stay intact', () => {
  for (const raw of [
    'salt to taste',
    '[?] tsp salt',
    '2 [?] water',
    '1/0 cup flour',
    '20 cm tin',
    '50% chocolate',
    '1,5 litres',
    '2 x 3 cm piece',
    '1-inch ginger',
  ]) {
    const item = parseIngredient(raw);
    assert.equal(item.quantity, null, raw);
    assert.equal(scaleIngredient(item, 2, 1), raw);
  }
});

test('web metadata includes a usable photo and only explicit numeric serving counts', () => {
  const page = (recipeYield) =>
    parsePage(
      '<script type="application/ld+json">' +
        JSON.stringify({
          '@type': 'Recipe',
          recipeYield,
          image: [{ url: '/image.jpg' }],
        }) +
        '</script>',
      'https://example.org/recipes/lemon',
    );
  assert.equal(page('4 servings').servings, 4);
  assert.equal(page(['Serves 3']).servings, 3);
  assert.equal(page('8 cookies').servings, undefined);
  assert.equal(page('4–6').servings, undefined);
  assert.equal(page(2).webPhoto, 'https://example.org/image.jpg');
});
