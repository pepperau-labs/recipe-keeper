import { chromium } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cookbook } from '../src/server.js';

const directory = mkdtempSync(join(tmpdir(), 'recipe-ui-'));
const mealplanDir = mkdtempSync(join(tmpdir(), 'recipe-ui-mp-'));
const cloudCalls = [];
const app = cookbook({
  directory,
  mealplanDir,
  cloud: {
    endpoint: 'https://openai.example.test/v1/chat/completions',
    model: 'gpt-test',
    apiKey: 'test-key',
    local: false,
  },
  cloudRequest: async (url, options) => {
    cloudCalls.push({ url, options });
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: 'Cake from cloud',
              servings: 4,
              ingredients: [
                {
                  amount: '375',
                  upper: null,
                  unit: 'g',
                  item: 'plain flour',
                  note: 'sifted',
                  uncertain: false,
                },
                {
                  amount: '100',
                  upper: null,
                  unit: 'ml',
                  item: 'milk',
                  note: null,
                  uncertain: true,
                },
              ],
              steps: ['Mix.', 'Bake.'],
            }),
          },
        },
      ],
    });
  },
}).listen(0, '127.0.0.1');
await once(app, 'listening');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => {
    console.log(e);
    errors.push(e);
  });
  let keepDraft = false;
  page.on('dialog', (dialog) => keepDraft ? dialog.dismiss() : dialog.accept());
  const origin = 'http://127.0.0.1:' + app.address().port;
  await page.route('**/*', (route) => {
    const url = route.request().url();
    assert.ok(url.startsWith(origin + '/'), 'Unexpected network request');
    if (url.endsWith('/api/page'))
      return route.fulfill({
        json: {
          text: 'Lemon slice',
          title: 'Lemon slice',
          ingredients: ['½ cup coconut'],
          steps: ['Chill for 2 hours'],
        },
      });
    return route.continue();
  });
  await page.goto(origin + '/');
  await page.waitForSelector('#empty');
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await fits();

  // Dark mode: toggle, contrast, persistence and OS preference default.
  assert.equal(await page.getAttribute('#themeToggle', 'aria-pressed'), 'false');
  await page.click('#themeToggle');
  await page.waitForFunction(
    () => getComputedStyle(document.getElementById('manual')).backgroundColor === 'rgb(30, 37, 30)',
  );
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  assert.equal(await page.getAttribute('#themeToggle', 'aria-pressed'), 'true');
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    'rgb(18, 22, 19)',
  );
  await fits();
  await page.reload();
  await page.waitForSelector('#themeToggle');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  await page.click('#themeToggle');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  const darkPage = await browser.newPage({ colorScheme: 'dark' });
  await darkPage.goto(origin + '/');
  await darkPage.waitForSelector('#themeToggle');
  assert.equal(await darkPage.getAttribute('html', 'data-theme'), 'dark');
  assert.equal(await darkPage.getAttribute('#themeToggle', 'aria-pressed'), 'true');
  await darkPage.close();
  await page.click('#manual');
  await page.fill('#title', 'Unsaved changes');
  keepDraft = true;
  for (const tab of ['#tabMenu', '#tabCookbook']) {
    await page.click(tab);
    assert.ok(await page.isVisible('#review'));
    assert.equal(await page.inputValue('#title'), 'Unsaved changes');
  }
  keepDraft = false;
  await page.click('#tabCookbook');
  await page.click('#manual');
  assert.equal(await page.inputValue('#title'), '');
  await page.click('#cancel');
  await page.click('#link');
  await page.fill('#url', 'https://example.org/lemon');
  await page.click('#web button');
  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  assert.equal(await page.innerText('#items li'), '½ cup coconut');
  const files = readdirSync(directory);
  assert.equal(files.length, 1);
  assert.ok(files[0].endsWith('.md'));
  const path = join(directory, files[0]);
  writeFileSync(path, readFileSync(path, 'utf8').replace('½ cup', '1 cup'));
  await page.click('#back');
  await page.fill('#search', 'coconut');
  await page.click('#cards button');
  assert.equal(await page.innerText('#items li'), '1 cup coconut');
  await page.click('#edit');
  await page.fill('#notes', 'Family favourite');
  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  assert.match(readFileSync(path, 'utf8'), /Family favourite/);
  await page.click('#remove');
  await page.waitForSelector('#empty');
  assert.deepEqual(readdirSync(directory), []);
  console.log('Link draft, Markdown save, external edit, search, update and delete passed');

  const png = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 500;
      canvas.height = 200;
      const ctx = canvas.getContext('2d');
      ctx.font = '32px serif';
      ctx.fillText('Lemon slice', 30, 50);
      ctx.fillText('½ cup coconut', 30, 110);
      return canvas.toDataURL().split(',')[1];
    }),
    'base64',
  );
  async function upload(kind, name, mimeType, buffer) {
    const picking = page.waitForEvent('filechooser');
    await page.click('#' + kind);
    await (await picking).setFiles({ name, mimeType, buffer });
    await page.waitForSelector('#pages img, #error:not([hidden])');
    assert.equal(await page.innerText('#error'), '');
    await fits();
  }
  await upload('photo', 'slice.png', 'image/png', png);
  await page.click('#pages button');
  await page.waitForSelector('#previews img');
  await page.fill('#title', 'Photographed dish');
  await page.fill('#servings', '4');
  await page.fill('#ingredients', '⅓ cup rice\n1–2 eggs\nsalt to taste');
  await page.fill('#steps', 'Cook for 10 minutes.');
  await page.click('#amountSummary');
  assert.match(await page.innerText('#doublePreview'), /⅔ cup rice/);
  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  const note = join(
    directory,
    readdirSync(directory).find((name) => name.endsWith('.md')),
  );
  const saved = readFileSync(note, 'utf8');
  assert.match(saved, /!\[Recipe photo\]\(photo-[a-f0-9]{64}\.jpg\)/);
  const rice = page.locator('#items').getByRole('checkbox', { name: '⅓ cup rice' });
  const cook = page.locator('#method').getByRole('checkbox', { name: 'Cook for 10 minutes.' });
  await rice.check();
  await cook.check();
  await page.fill('#target', '12');
  assert.equal(await page.innerText('#items li:first-child'), '1 cup rice');
  assert.equal(await page.innerText('#items li:nth-child(2)'), '3–6 eggs');
  assert.match(await page.innerText('#items li:last-child'), /salt to taste/);
  assert.equal(await page.innerText('#method li'), 'Cook for 10 minutes.');
  assert.ok(await page.locator('#items').getByRole('checkbox', { name: '1 cup rice' }).isChecked());
  assert.ok(await cook.isChecked());
  await page.click('#back');
  await page.getByRole('button', { name: /Photographed dish/ }).click();
  assert.ok(await rice.isChecked());
  assert.ok(await cook.isChecked());
  await page.getByRole('button', { name: 'Reset checklist' }).click();
  assert.equal(await rice.isChecked(), false);
  assert.equal(await cook.isChecked(), false);
  assert.equal(await page.locator('#baseServings, [data-factor]').count(), 0);
  await page.fill('#target', '2');
  assert.equal(await page.inputValue('#target'), '2');
  assert.equal(await page.innerText('#items li:first-child'), '⅙ cup rice');
  await page.click('#more');
  assert.equal(await page.inputValue('#target'), '3');
  assert.equal(readFileSync(note, 'utf8'), saved);
  await fits();
  await page.reload();
  await page.waitForSelector('#cards img');
  await page.click('#cards button');
  await page.waitForFunction(() => document.querySelector('#heroPhoto').naturalWidth > 0);
  assert.ok(await page.locator('#hero').evaluate((hero) => {
    const photo = hero.querySelector('#heroPhoto').getBoundingClientRect();
    const action = hero.querySelector('#addToPlanner').getBoundingClientRect();
    return photo.top <= action.top && photo.bottom >= action.bottom && photo.right >= action.right;
  }), 'Recipe actions should overlay the cover');
  await page.setViewportSize({ width: 320, height: 700 });
  await fits();
  assert.ok(await page.locator('.detail-actions button').evaluateAll((buttons) => {
    const bounds = buttons.map((button) => button.getBoundingClientRect());
    return bounds.every((box) => box.top === bounds[0].top && box.width >= 44 && box.height >= 44);
  }), 'Recipe actions should fit one row with touch targets at 320px');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Expand recipe photo' }).click();
  await page.waitForSelector('#photoDialog[open]');
  await page.waitForFunction(() => document.querySelector('#expandedPhoto').naturalWidth > 0);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#photoDialog[open]', { state: 'hidden' });
  assert.ok(await page.locator('#expandPhoto').evaluate((button) => document.activeElement === button));
  assert.equal(await page.inputValue('#target'), '4');
  await page.click('#edit');
  const secondPng = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 500;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'gold';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL().split(',')[1];
  }), 'base64');
  await page.setInputFiles('#attachments', { name: 'another.png', mimeType: 'image/png', buffer: secondPng });
  await page.waitForSelector('#previews div:nth-child(2) img');
  await page.click('#previews div:nth-child(2) button:first-of-type');

  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  await page.getByRole('button', { name: 'Expand recipe photo' }).click();
  await page.getByRole('button', { name: 'Show photo 2' }).click();
  assert.match(await page.getAttribute('#expandedPhoto', 'alt'), /photo 2$/);
  await page.getByRole('button', { name: 'Close photo' }).click();
  await page.click('#edit');
  await page.click('#previews div:nth-child(2) button:last-of-type');
  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  await page.click('#back');
  console.log('Mobile serving controls, unchanged base file, photo attachment and reload passed');
  for (const scan of [false, true]) {
    const pdf = await PDFDocument.create();
    for (const text of [
      'Lemon slice\nIngredients\n½ cup coconut',
      'Instructions\nChill for 2 hours',
    ]) {
      const sheet = pdf.addPage([500, 200]);
      if (scan) sheet.drawImage(await pdf.embedPng(png));
      else sheet.drawText(text, { x: 20, y: 150 });
    }
    await upload('pdf', 'slice.pdf', 'application/pdf', Buffer.from(await pdf.save()));
    assert.equal(await page.locator('#pages img').count(), 2);
    if (!scan) {
      assert.match(await page.innerText('#raw'), /Chill for 2 hours/);
      assert.equal(await page.inputValue('#title'), 'Lemon slice');
      assert.equal(await page.inputValue('#ingredients'), '½ cup coconut');
      assert.equal(await page.inputValue('#steps'), 'Chill for 2 hours');
    }
    await page.click('#cancel');
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('#manual');
  await page.fill('#title', 'Test');
  await page.fill('#servings', '4');
  await page.fill('#ingredients', '250 ml water\n100 g flour');
  await page.fill('#steps', 'Boil.');
  await page.click('#amountSummary');
  assert.equal(await page.inputValue('#previewServings'), '8');
  assert.match(await page.innerText('#doublePreview'), /500 ml water/);
  assert.match(await page.innerText('#doublePreview'), /200 g flour/);
  await page.fill('#previewServings', '6');
  assert.match(await page.innerText('#doublePreview'), /375 ml water/);
  assert.match(await page.innerText('#doublePreview'), /150 g flour/);
  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  await fits();
  assert.equal(await page.innerText('#targetLabel'), 'Servings');
  assert.equal(await page.inputValue('#target'), '4');

  await page.fill('#target', '6');
  assert.equal(await page.innerText('#items li:nth-child(1)'), '375 ml water');
  assert.equal(await page.innerText('#items li:nth-child(2)'), '150 g flour');
  await page.click('#less');
  assert.equal(await page.inputValue('#target'), '5');
  await page.fill('#target', '8');
  assert.equal(await page.inputValue('#target'), '8');
  await page.fill('#target', '4');
  assert.equal(await page.inputValue('#target'), '4');
  assert.equal(await page.innerText('#items li:first-child'), '250 ml water');
  assert.equal(await page.innerText('#items li:last-child'), '100 g flour');
  await fits();

  // Unknown servings scale in batches until the original yield is saved in Edit.
  await page.click('#back');
  await page.click('#manual');
  await page.fill('#title', 'Batch-only dish');
  await page.fill('#ingredients', '200g–300g flour');
  await page.fill('#steps', 'Bake.');
  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  assert.equal(await page.innerText('#targetLabel'), 'Batches');
  assert.equal(await page.inputValue('#target'), '1');
  await page.fill('#target', '1.5');
  assert.equal(await page.innerText('#items li'), '300–450 g flour');
  await fits();

  // OpenAI-compatible one-time consent flow: preview sends nothing, decline keeps draft, approved
  // result waits for explicit apply before touching manual edits.
  await page.click('#back');
  await page.click('#link');
  await page.fill('#url', 'https://example.org/cloud');
  await page.click('#web button');
  await page.waitForSelector('#extractCloud:not([hidden])');
  await page.fill('#ingredients', '999 g manual edit');
  await page.click('#extractCloud');
  await page.waitForSelector('#consentDialog[open]');
  const dialogText = await page.innerText('#consentDialog');
  assert.match(dialogText, /OpenAI-compatible/);
  assert.match(dialogText, /gpt-test/);
  assert.match(dialogText, /openai\.example\.test/);
  assert.match(await page.innerText('#consentText'), /Lemon slice/);
  assert.equal(cloudCalls.length, 0, 'consent preview must not contact upstream');
  await fits();
  await page.click('#consentCancel');
  await page.waitForFunction(() => !document.getElementById('consentDialog').open);
  assert.equal(cloudCalls.length, 0, 'declining consent must not contact upstream');
  assert.equal(await page.textContent('#consentText'), '');
  assert.equal(await page.inputValue('#ingredients'), '999 g manual edit');

  await page.click('#extractCloud');
  await page.waitForSelector('#consentDialog[open]');
  await page.click('#consentSend');
  await page.waitForSelector('#proposal:not([hidden])');
  assert.equal(cloudCalls.length, 1, 'approved send contacts upstream exactly once');
  assert.equal(await page.inputValue('#ingredients'), '999 g manual edit', 'manual edits kept until apply');
  assert.match(await page.innerText('#proposalIngredients'), /375 g plain flour, sifted/);
  assert.ok((await page.innerText('#proposalIngredients')).includes('[?] 100 ml milk'));
  await fits();

  await page.click('#applyProposal');
  assert.equal(await page.inputValue('#ingredients'), '375 g plain flour, sifted\n[?] 100 ml milk');
  assert.equal(await page.inputValue('#title'), 'Cake from cloud');
  assert.equal(await page.inputValue('#servings'), '4');
  await page.click('#draft .primary');
  await page.waitForSelector('#detail');
  await page.fill('#target', '6');
  assert.equal(await page.innerText('#items li:first-child'), '562.5 g plain flour, sifted');
  assert.ok((await page.innerText('#items li:last-child')).startsWith('[?] 100 ml milk'));
  await fits();

  // Add this recipe to a date with an existing menu, without leaving the recipe or duplicating it.
  const readPlan = () => page.evaluate(async () => (await fetch('./api/mealplan')).json());
  const recipes = await page.evaluate(async () => (await (await fetch('./api/library')).json()).recipes);
  const existing = recipes.find((r) => r.title === 'Test').file;
  const added = recipes.find((r) => r.title === 'Cake from cloud').file;
  const future = new Date((await readPlan()).today + 'T12:00:00Z');
  future.setUTCDate(future.getUTCDate() + 20);
  const date = future.toISOString().slice(0, 10);
  assert.equal((await page.request.post(origin + '/api/mealplan', {
    data: { updates: { [date]: [existing] } },
  })).ok(), true);
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Add to planner' }).click();
    await page.waitForSelector('#planDialog[open]');
    assert.equal(await page.inputValue('#planDate'), (await readPlan()).today);
    await page.fill('#planDate', date);
    await page.getByRole('button', { name: 'Add recipe' }).click();
    await page.waitForSelector('#planDialog[open]', { state: 'hidden' });
    assert.deepEqual((await readPlan()).entries[date].map((r) => r.file), [existing, added]);
    assert.equal(await page.innerText('#name'), 'Cake from cloud');
    assert.equal(await page.inputValue('#target'), '6');
  }

  // Food calendar & weekly menu: multi-pick recipes, persist across reload, quick assign,
  // remove, month view, navigation, copy week to next week, dark mode and mobile fit.
  // Enter directly from a newly saved recipe. The picker must include it.
  await page.click('#tabMenu');
  await page.waitForSelector('#menu:not([inert]) .menu-day');
  assert.ok((await page.innerText('#quickRecipe')).includes('Cake from cloud'));
  assert.equal(await page.locator('.menu-day').count(), 7);
  await fits();

  await page.locator('.menu-day').nth(0).locator('[data-add-day]').click();
  await page.waitForSelector('#pickerDialog[open]');
  await page.locator('#pickerList input[type="checkbox"]').nth(0).check();
  await page.locator('#pickerList input[type="checkbox"]').nth(1).check();
  await fits();
  await page.click('#pickerSave');
  await page.waitForFunction(() => !document.getElementById('pickerDialog').open);
  await page.waitForFunction(() => document.querySelectorAll('.menu-day')[0].querySelectorAll('.menu-item').length === 2);
  assert.match(await page.innerText('#menuStatus'), /Saved/);

  await page.reload();
  await page.click('#tabMenu');
  await page.waitForSelector('.menu-day');
  assert.equal(await page.locator('.menu-day').nth(0).locator('.menu-item').count(), 2);

  // While the picker is open another household member changes Tuesday.
  const tuesday = (await readPlan()).week[1];
  await page.locator('.menu-day').nth(1).locator('[data-add-day]').click();
  await page.locator('#pickerList input').first().check();
  const selected = await page.locator('#pickerList input').first().inputValue();
  const other = recipes.find((recipe) => recipe.file !== selected).file;
  await page.request.post(origin + '/api/mealplan', { data: { add: { date: tuesday, file: other } } });
  await page.click('#pickerSave');
  await page.waitForSelector('#pickerDialog[open] #pickerError:not(:empty)');
  assert.match(await page.innerText('#pickerError'), /changed/);
  assert.deepEqual((await readPlan()).entries[tuesday].map((r) => r.file), [other]);
  assert.equal(await page.locator('#pickerList input:checked').count(), 2);
  await page.click('#pickerSave');
  await page.waitForSelector('#pickerDialog', { state: 'hidden' });
  assert.deepEqual((await readPlan()).entries[tuesday].map((r) => r.file), [other, selected]);

  // A failed write must leave the picker and selections available for retry.
  await page.locator('.menu-day').nth(1).locator('[data-add-day]').click();
  await page.route('**/api/mealplan', (route) => route.fulfill({
    status: 500, json: { error: 'Check app storage.' },
  }), { times: 1 });
  await page.click('#pickerSave');
  await page.waitForSelector('#pickerError:not(:empty)');
  assert.match(await page.innerText('#pickerError'), /storage/);
  assert.equal(await page.locator('#pickerList input:checked').count(), 2);
  await page.click('#pickerCancel');

  const quickOption = await page.locator('#quickRecipe option').nth(2).innerText();
  await page.selectOption('#quickRecipe', { index: 2 });
  await page.locator('.quick-day').nth(2).click();
  await page.waitForFunction((title) => document.querySelectorAll('.menu-day')[2].innerText.includes(title), quickOption);

  await page.locator('.menu-day').nth(0).locator('.menu-remove').nth(0).click();
  await page.waitForFunction(() => document.querySelectorAll('.menu-day')[0].querySelectorAll('.menu-item').length === 1);

  await page.click('#modeMonth');
  await page.waitForSelector('#monthGrid:not([hidden])');
  assert.ok((await page.locator('.cal-cell').count()) >= 28);
  assert.ok(await page.locator('#monthGrid .menu-chip').count() > 0);
  await fits();

  await page.click('#modeWeek');
  const labelBefore = await page.innerText('#menuPeriodLabel');
  await page.click('#copyWeekNext');
  await page.waitForFunction(() => document.getElementById('menuStatus').textContent.includes('Copied'));
  await page.click('#menuNext');
  await page.waitForFunction((prev) => document.getElementById('menuPeriodLabel').textContent !== prev, labelBefore);
  assert.equal(await page.locator('.menu-day').nth(0).locator('.menu-item').count(), 1);
  assert.ok((await page.locator('.menu-day').nth(2).innerText()).includes(quickOption));
  await page.click('#menuToday');
  await page.waitForFunction((prev) => document.getElementById('menuPeriodLabel').textContent === prev, labelBefore);

  // Open a recipe from the day card and come back to the calendar tab
  await page.locator('.menu-day').nth(0).locator('.menu-open').nth(0).click();
  await page.waitForSelector('#detail:not([hidden])');
  await page.click('#tabMenu');
  await page.waitForSelector('#menu:not([hidden])');
  await page.click('#themeToggle');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  await fits();
  await page.click('#themeToggle');
  await page.click('#tabCookbook');
  await page.waitForSelector('#library:not([hidden])');

  // Tablet portrait/landscape retain the ruled multi-column layouts on touch screens.
  const tablet = await browser.newPage({ hasTouch: true });
  tablet.on('pageerror', (error) => errors.push(error));
  const gridTracks = (selector) => tablet.locator(selector).evaluate(
    (grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length,
  );
  const tabletFits = async () => assert.ok(await tablet.evaluate(
    () => document.documentElement.scrollWidth === innerWidth,
  ));
  for (const [width, height, cardColumns] of [[768, 1024, 2], [1024, 768, 3]]) {
    await tablet.setViewportSize({ width, height });
    await tablet.emulateMedia({ colorScheme: width === 768 ? 'light' : 'dark' });
    await tablet.goto(origin + '/');
    const card = tablet.locator('.recipe-card').first();
    await card.waitFor();
    assert.equal(await gridTracks('#cards'), cardColumns);
    assert.ok(await card.evaluate((button) => {
      const title = button.querySelector('.card-title').getBoundingClientRect();
      const metadata = button.querySelector('small').getBoundingClientRect();
      return getComputedStyle(button).borderRadius === '0px' && title.bottom < metadata.top;
    }));
    await tabletFits();
    await card.click();
    assert.equal(await gridTracks('#detail .columns'), 2);
    await tabletFits();
    await tablet.click('#tabMenu');
    await tablet.locator('.menu-day').first().waitFor();
    assert.equal(await gridTracks('.menu-day:first-child'), 3);
    assert.ok((await tablet.locator('.menu-add').first().boundingBox()).height >= 44);
    await tabletFits();
    await tablet.click('#modeMonth');
    assert.equal(await tablet.getAttribute('#modeMonth', 'aria-pressed'), 'true');
    assert.equal(await gridTracks('.menu-cal-grid'), 7);
    await tabletFits();
  }
  await tablet.close();
  assert.deepEqual(errors, []);
  console.log('Photo, PDF, manual save, calendar, and phone/tablet layout passed');
} finally {
  await browser.close();
  app.close();
  rmSync(directory, { recursive: true, force: true });
  rmSync(mealplanDir, { recursive: true, force: true });
}
