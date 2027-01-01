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
    ['0.1 g yeast', '0.3 g yeast'],
  ])
    assert.equal(scaleIngredient(parseIngredient(line), 3, 1), expected);
  const item = parseIngredient('2 eggs');
  assert.equal(scaleIngredient(item, 1, 4), '½ egg');
  assert.equal(scaleIngredient(item, 2, 4), '1 egg');
  assert.equal(scaleIngredient(item, 4, 4), '2 eggs');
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
    '1,000 g water',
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
