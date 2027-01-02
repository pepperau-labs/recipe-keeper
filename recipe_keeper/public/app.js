import { parseIngredient, scaleIngredient } from './amounts.js';
const $ = (id) => document.getElementById(id);

const themeStorageKey = 'recipe-keeper-theme';
function storedTheme() {
  try {
    const value = localStorage.getItem(themeStorageKey);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  $('themeToggle').setAttribute('aria-pressed', String(theme === 'dark'));
  $('themeToggle').textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
}
applyTheme(
  storedTheme() || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
);
$('themeToggle').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try {
    localStorage.setItem(themeStorageKey, next);
  } catch {
    /* Private browsing may disable storage. */
  }
};

let dailyFile,
  lastSync,
  library = [],
  model,
  cloudInfo,
  draft,
  proposal = null,
  current;

async function api(path, data) {
  const response = await fetch(
    './api/' + path,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : {},
  );
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Recipe Keeper is unavailable. Check your connection or reopen the app in Home Assistant.');
  const value = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.error), { status: response.status });
  return value;
}

function message(error) {
  $('error').hidden = !error;
  $('error').textContent = error?.message || '';
  if (error) $('error').scrollIntoView();
}

function show(id) {
  message(null);
  for (const view of ['library', 'review', 'detail', 'menu']) $(view).hidden = id !== view;
  const onMenu = id === 'menu';
  $('tabCookbook').setAttribute('aria-pressed', String(!onMenu));
  $('tabMenu').setAttribute('aria-pressed', String(onMenu));
  window.scrollTo(0, 0);
}
function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function render() {
  $('cards').replaceChildren();
  $('empty').hidden = library.length > 0;
  const term = $('search').value.trim().toLowerCase();
  for (const recipe of library) {
    if (![recipe.title, ...recipe.ingredients].join(' ').toLowerCase().includes(term)) continue;
    const card = element('button', '', 'recipe-card');
    const text = element('span', '', 'card-copy');
    text.append(element('span', recipe.title, 'card-title'));
    if (recipe.photos?.length) {
      const cover = new Image();
      cover.loading = 'lazy';
      cover.alt = '';
      cover.src = imageSource(recipe.photos[0]);
      cover.onerror = () => cover.remove();
      card.prepend(cover);
    }
    text.append(
      element(
        'small',
        (recipe.servings ? 'Serves ' + recipe.servings + ' · ' : '') +
          recipe.ingredients.length +
          ' ingredients · ' +
          recipe.steps.length +
          ' steps',
      ),
    );
    if (recipe.file === dailyFile) text.append(element('span', 'Recipe of the day', 'card-featured'));
    card.append(text);
    card.onclick = () => detail(recipe);
    $('cards').append(card);
  }
  if (library.length && !$('cards').childElementCount)
    $('cards').append(element('p', 'No matching recipes.', 'no-results'));
}
function showSync(state) {
  $('gitStatus').hidden = state.status === 'disabled';
  $('gitStatus').classList.toggle('warning', ['error', 'conflict'].includes(state.status));
  $('syncNow').disabled = state.status === 'syncing';
  const labels = {
    error: state.message,
    conflict: 'Both copies changed. Resolve before retrying: ' + (state.conflicts || []).join(', '),
    pending: 'Local changes waiting to sync',
    syncing: 'Syncing with Git…',
    synced: 'Synced with Git · ' + new Date(state.lastSuccess).toLocaleString(),
  };
  $('syncInfo').textContent = labels[state.status] || '';
  lastSync = state.lastSuccess;
}
async function pollSync() {
  if ($('gitStatus').hidden || document.hidden) return;
  try {
    const state = await api('sync');
    if (state.lastSuccess !== lastSync && !$('library').hidden) await refresh();
    else showSync(state);
  } catch {
    $('syncInfo').textContent = 'Waiting for Recipe Keeper…';
  }
}
$('syncNow').onclick = async () => {
  $('syncNow').disabled = true;
  $('syncInfo').textContent = 'Syncing with Git…';
  try {
    showSync(await api('sync', {}));
    if (!$('library').hidden) await refresh();
  } catch (err) {
    $('syncNow').disabled = false;
    message(err);
  }
};
setInterval(pollSync, 5000);
let refreshId = 0;
async function refresh() {
  const request = ++refreshId;
  try {
    const result = await api('library');
    if (request !== refreshId) return;
    library = result.recipes;
    $('warnings').hidden = !result.warnings?.length;
    $('warnings').textContent = result.warnings?.join(' ') || '';
    dailyFile = result.daily?.file;
    showSync(result.sync);
    model = result.model;
    cloudInfo = result.cloud;
    $('status').textContent = model || cloudInfo ? 'AI available' : 'Local library';
    $('skipped').hidden = !result.skipped.length;
    $('skipped').textContent = 'Could not read these files: ' + result.skipped.join(', ');
    render();
    return true;
  } catch (err) {
    message(err);
    return false;
  }
}
function home() {
  show('library');
  current = null;
  $('search').value = '';
  refresh();
}
$('search').oninput = render;
$('back').onclick = home;
window.addEventListener('focus', () => {
  if (!$('library').hidden) refresh();
});

function imageSource(photo) {
  return typeof photo === 'string'
    ? './api/photos/' + photo
    : 'data:image/jpeg;base64,' + photo.jpeg;
}

function showPhotos(recipe) {
  const photos = recipe.photos || [];
  const cover = $('heroPhoto');
  const expanded = $('expandedPhoto');
  const expand = $('expandPhoto');
  const thumbnails = $('thumbnails');
  cover.hidden = expand.hidden = !photos.length;
  thumbnails.hidden = photos.length < 2;
  thumbnails.replaceChildren();
  cover.removeAttribute('src');
  expanded.removeAttribute('src');
  expand.onclick = null;
  if (!photos.length) return;
  cover.onerror = () => { cover.hidden = expand.hidden = true; };
  cover.src = imageSource(photos[0]);
  function select(index) {
    expanded.alt = recipe.title + ' · photo ' + (index + 1);
    expanded.src = imageSource(photos[index]);
    Array.from(thumbnails.children).forEach((node, i) =>
      node.setAttribute('aria-pressed', i === index),
    );
  }
  if (photos.length > 1)
    photos.forEach((photo, index) => {
      const btn = element('button', '');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Show photo ' + (index + 1));
      const img = new Image();
      img.alt = '';
      img.src = imageSource(photo);
      btn.append(img);
      btn.onclick = () => select(index);
      thumbnails.append(btn);
    });
  expand.onclick = () => {
    select(0);
    $('photoDialog').showModal();
  };
}

// Checklist state is temporary and separate from the saved recipe.
const cookingChecks = new Map();

function checklistRow(text, checked, onChange) {
  const row = element('li', '', 'checklist-row');
  const label = element('label', '');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.onchange = () => onChange(box.checked);
  label.append(box, element('span', text, 'checklist-text'));
  row.append(label);
  return row;
}

function setupScaling(recipe, checked, toggle) {
  const ingredients = recipe.ingredients.map(parseIngredient);
  const rows = ingredients.map((_, i) => {
    const row = checklistRow('', checked.has(i), (value) => toggle(checked, i, value));
    const text = row.querySelector('.checklist-text');
    const amount = document.createTextNode('');
    const badge = element('small', 'Unchanged');
    text.append(amount, badge);
    return { row, amount, badge };
  });
  $('items').replaceChildren(...rows.map(({ row }) => row));
  const target = $('target');
  const base = recipe.servings ?? 1;
  $('targetLabel').textContent = recipe.servings ? 'Servings' : 'Batches';
  $('less').setAttribute('aria-label', recipe.servings ? 'Decrease servings' : 'Decrease batches');
  $('more').setAttribute('aria-label', recipe.servings ? 'Increase servings' : 'Increase batches');
  function update(value) {
    const original = base * 4;
    const scaled = Math.round(value * 4);
    if (!Number.isFinite(value) || value < 0.25 || value > 4000 || !Number.isInteger(value * 4)) {
      $('scaleNotice').textContent = 'Choose a number from ¼ to 4,000 in quarter steps.';
      return;
    }
    ingredients.forEach((item, i) => {
      rows[i].amount.data = scaleIngredient(item, scaled, original);
      rows[i].badge.hidden = scaled === original || Boolean(item.quantity);
    });
    $('scaleNotice').textContent =
      scaled === original
        ? ''
        : 'Ingredient amounts scaled. Instructions stay the same.';
    $('less').disabled = value <= 0.25;
    $('more').disabled = value >= 4000;
  }
  function set(value) {
    const clamped = Math.max(0.25, Math.min(4000, value));
    target.value = clamped;
    update(clamped);
  }
  target.oninput = () => update(target.valueAsNumber);
  target.onchange = () => {
    if (!target.validity.valid) set(base);
  };
  $('less').onclick = () => set((target.valueAsNumber || base) - 1);
  $('more').onclick = () => set((target.valueAsNumber || base) + 1);
  set(base);
}

let previewCustom = false;
function previewScaling() {
  const items = lines('ingredients').map(parseIngredient);
  const scalable = items.filter((item) => item.quantity).length;
  const servingsValue = $('servings').valueAsNumber;
  const base = Number.isFinite(servingsValue) && servingsValue >= 1 ? servingsValue : 1;
  const previewInput = $('previewServings');
  if (!previewCustom) previewInput.value = Math.min(4000, Math.round(base * 2 * 4) / 4);
  const target = previewInput.valueAsNumber;
  const validTarget =
    Number.isFinite(target) && target >= 0.25 && target <= 4000 && Number.isInteger(target * 4);
  $('amountSummary').textContent = items.length
    ? scalable + ' of ' + items.length + ' amounts scale'
    : 'Check ingredient scaling';
  $('doublePreview').replaceChildren(
    ...items.map((item) => {
      const li = element(
        'li',
        validTarget
          ? scaleIngredient(item, Math.round(target * 4), Math.round(base * 4))
          : item.raw,
      );
      if (validTarget && target !== base && !item.quantity)
        li.append(element('small', 'Unchanged'));
      return li;
    }),
  );
}
$('ingredients').oninput = previewScaling;
$('servings').oninput = previewScaling;
$('previewServings').oninput = () => {
  previewCustom = true;
  previewScaling();
};

function previewPhotos() {
  $('previews').replaceChildren();
  draft.photos.forEach((photo, index) => {
    const item = element('div', '');
    const img = new Image();
    img.alt = 'Recipe photo ' + (index + 1);
    img.src = imageSource(photo);
    item.append(img);
    for (const action of ['Cover', 'Remove']) {
      const btn = element('button', action === 'Cover' && index ? 'Set cover' : action);
      btn.type = 'button';
      btn.disabled = action === 'Cover' && !index;
      btn.onclick = () => {
        draft.photos.splice(index, 1);
        if (action === 'Cover') draft.photos.unshift(photo);
        previewPhotos();
      };
      item.append(btn);
    }
    $('previews').append(item);
  });
  $('photoHelp').textContent = draft.photos.length
    ? 'Removing a photo unlinks it. The file stays in the cookbook folder.'
    : 'Up to six photos. The first appears on the cookbook card.';
}

async function addPhotos(load) {
  const pending = draft;
  const field = $('photoField');
  const save = $('draft').querySelector('.primary');
  if (field.inert || save.disabled) return;
  field.inert = save.disabled = $('cancel').disabled = true;
  $('photoHelp').textContent = 'Preparing photos…';
  try {
    const files = await load();
    if (pending.photos.length + files.length > 6)
      throw new Error('Choose up to six photos per recipe.');
    const additions = [];
    for (const file of files) {
      if (
        file.size > 10 * 1024 * 1024 ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
      )
        throw new Error('Choose JPEG, PNG or WebP photos up to 10 MiB each.');
      const jpeg = (await photo(file)).images[0];
      if (jpeg.length > 2796204) throw new Error('This photo is too large. Try a smaller image.');
      if (![...pending.photos, ...additions].some((item) => item.jpeg === jpeg))
        additions.push({ jpeg });
    }
    pending.photos.push(...additions);
    previewPhotos();
  } catch (err) {
    $('photoHelp').textContent = err.message;
  } finally {
    field.inert = save.disabled = $('cancel').disabled = false;
  }
}

$('attach').onclick = () => $('attachments').click();
$('attachments').onchange = () => {
  const files = Array.from($('attachments').files);
  $('attachments').value = '';
  if (files.length) addPhotos(() => files);
};
$('websitePhoto').onclick = () =>
  addPhotos(async () => {
    const { data, type } = await api('web-photo', { url: draft.webPhoto });
    return [new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type })];
  });

function detail(recipe) {
  current = recipe;
  $('name').textContent = recipe.title;
  $('planNotice').textContent = '';
  $('original').hidden = !recipe.url;
  $('original').href = recipe.url;
  const progress = cookingChecks.get(recipe.file);
  if (!progress || progress.revision !== recipe.revision) {
    cookingChecks.set(recipe.file, { revision: recipe.revision, items: new Set(), steps: new Set() });
  }
  const { items, steps } = cookingChecks.get(recipe.file);
  const reset = $('resetChecklist');
  const updateReset = () => { reset.hidden = !items.size && !steps.size; };
  const toggle = (set, i, checked) => {
    if (checked) set.add(i);
    else set.delete(i);
    updateReset();
  };
  reset.onclick = () => {
    items.clear();
    steps.clear();
    const boxes = $('detail').querySelectorAll('.checklist-row input');
    for (const box of boxes) box.checked = false;
    boxes[0]?.focus();
    updateReset();
  };
  updateReset();
  setupScaling(recipe, items, toggle);
  showPhotos(recipe);
  $('method').replaceChildren(...recipe.steps.map((line, i) =>
    checklistRow(line, steps.has(i), (checked) => toggle(steps, i, checked)),
  ));
  $('detailNotes').textContent = recipe.notes;
  show('detail');
}
$('edit').onclick = () => review(current);
$('remove').onclick = async () => {
  if (!confirm('Delete “' + current.title + '” and its Markdown file?')) return;
  try {
    await api('remove', { file: current.file, revision: current.revision });
    cookingChecks.delete(current.file);
    home();
  } catch (err) {
    message(err);
  }
};

function populate(recipe) {
  $('title').value = recipe.title || '';
  $('ingredients').value = recipe.ingredients?.join('\n') || '';
  previewScaling();
  if (recipe.servings && !$('servings').value) $('servings').value = recipe.servings;
  $('steps').value = recipe.steps?.join('\n') || '';
}
function fromHeadings(text) {
  const rows = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const portions = rows.find((line) => /^(?:serves|servings):?\s+\d{1,3}$/i.test(line));
  if (portions) rows.splice(rows.indexOf(portions), 1);
  const ingredients = rows.findIndex((line) => /^ingredients\s*:?$/i.test(line));
  const method = rows.findIndex((line) =>
    /^(instructions|directions|method|steps)\s*:?$/i.test(line),
  );
  if (ingredients < 0 || method <= ingredients + 1) return {};
  return {
    servings: portions ? Number(portions.match(/\d+$/)[0]) : null,
    title: ingredients === 1 ? rows[0] : '',
    ingredients: rows.slice(ingredients + 1, method).map((line) => line.replace(/^[-*•]\s+/, '')),
    steps: rows.slice(method + 1).map((line) => line.replace(/^\d+[.)]\s+/, '')),
  };
}

function review(recipe = {}) {
  if (recipe.text && !recipe.ingredients?.length && !recipe.steps?.length) {
    const fields = fromHeadings(recipe.text);
    recipe = {
      ...recipe,
      ...fields,
      servings: recipe.servings ?? fields.servings,
      title: recipe.title || fields.title,
    };
  }
  draft = {
    id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join(''),
    ...recipe,
    photos: [...(recipe.photos || [])],
  };
  $('amountCheck').open = false;
  previewCustom = false;
  $('servings').value = recipe.servings ?? '';
  $('websitePhoto').hidden = !recipe.webPhoto;
  previewPhotos();
  $('sourceUrl').value = recipe.url || '';
  $('notes').value = recipe.notes || '';
  populate(recipe);
  $('pages').replaceChildren();
  for (const [i, image] of (recipe.images || []).entries()) {
    const img = new Image();
    img.alt = 'Source page ' + (i + 1);
    img.src = 'data:image/jpeg;base64,' + image;
    const keep = element('button', 'Use as recipe photo');
    keep.onclick = () =>
      addPhotos(() => [
        new Blob([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }),
      ]);
    $('pages').append(img, keep);
  }
  $('raw').textContent = recipe.text || '';
  $('source').scrollTop = 0;
  const hasSource = !!(recipe.text || recipe.images?.length);
  $('source').hidden = !hasSource;
  proposal = null;
  $('proposal').hidden = true;
  $('extract').hidden = !model || !hasSource;
  $('extract').textContent = 'Read with local AI · ' + model;
  $('extractCloud').hidden = !cloudInfo || !hasSource;
  $('extractCloud').textContent = cloudInfo
    ? 'Extract with OpenAI-compatible AI · ' + cloudInfo.model
    : '';
  $('advice').textContent = !hasSource
    ? 'Each recipe is saved as a Markdown file.'
    : model || cloudInfo
      ? 'Check the original before saving. AI results are shown as a suggestion until you apply them.'
      : 'AI extraction is off. Check the source and fill in any missing details.';
  $('web').reset();
  $('web').hidden = true;
  show('review');
}
function clearDraft() {
  draft = null;
  proposal = null;
  $('proposal').hidden = true;
  $('previews').replaceChildren();
  $('draft').reset();
  $('pages').replaceChildren();
  $('raw').textContent = '';
  $('proposalIngredients').replaceChildren();
  $('proposalSteps').replaceChildren();
  $('proposalTitle').textContent = $('proposalServings').textContent = '';
  $('doublePreview').replaceChildren();
}
function leaveDraft() {
  if ($('library').inert || $('cancel').disabled) return false;
  if (!draft) return true;
  if (!confirm('Discard this draft?')) return false;
  clearDraft();
  return true;
}
$('cancel').onclick = () => {
  if (!leaveDraft()) return;
  if (current) detail(current);
  else home();
};
window.onbeforeunload = (event) => {
  if (draft) {
    event.preventDefault();
    event.returnValue = true;
  }
};

function proposeResult(result, label) {
  proposal = result;
  $('proposalSource').textContent =
    label + ' suggestion — nothing in your draft changes until you choose Use suggestion.';
  $('proposalTitle').textContent = result.title || '(No title returned)';
  $('proposalServings').textContent = result.servings ? ' · Serves ' + result.servings : '';
  $('proposalIngredients').replaceChildren(
    ...(result.ingredients || []).map((line) => element('li', line)),
  );
  $('proposalSteps').replaceChildren(...(result.steps || []).map((line) => element('li', line)));
  $('proposal').hidden = false;
  $('advice').textContent =
    'Suggestion ready below. Compare with the source and your edits before applying. Flagged lines start with [?] and will not scale.';
}
$('applyProposal').onclick = () => {
  if (!proposal) return;
  $('title').value = proposal.title || '';
  $('ingredients').value = (proposal.ingredients || []).join('\n');
  $('steps').value = (proposal.steps || []).join('\n');
  $('servings').value = proposal.servings ?? '';
  previewCustom = false;
  previewScaling();
  proposal = null;
  $('proposal').hidden = true;
  $('advice').textContent = 'Applied suggestion. Check quantities and [?] marks against the original before saving.';
};
$('dismissProposal').onclick = () => {
  proposal = null;
  $('proposal').hidden = true;
};

$('extract').onclick = async () => {
  const pending = draft;
  const button = $('extract');
  button.disabled = true;
  $('advice').textContent = 'Reading locally… You can keep editing.';
  try {
    const result = await api('local', { text: draft.text || '', images: draft.images || [] });
    if (draft !== pending) return;
    proposeResult(result, 'Local AI');
  } catch (err) {
    if (draft === pending) $('advice').textContent = err.message + ' Your draft is unchanged.';
  } finally {
    button.disabled = false;
  }
};

let pendingConsent = null;
const consentDialog = $('consentDialog');
function closeConsentDialog() {
  if (consentDialog.open) consentDialog.close();
  $('consentText').textContent = '';
  $('consentImages').replaceChildren();
}
async function cancelConsent() {
  const pending = pendingConsent;
  pendingConsent = null;
  closeConsentDialog();
  if (pending) {
    try {
      await api('extract/cloud/cancel', { token: pending.token });
    } catch {
      /* Token also expires on its own and cannot be replayed. */
    }
  }
}
consentDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (!$('consentSend').disabled) cancelConsent();
});
$('consentCancel').onclick = cancelConsent;

$('extractCloud').onclick = async () => {
  const pending = draft;
  const button = $('extractCloud');
  button.disabled = true;
  $('advice').textContent = 'Preparing payload preview — nothing is being sent yet…';
  try {
    const source = { text: draft.text || '', images: draft.images || [] };
    const preview = await api('extract/cloud/preview', source);
    if (draft !== pending) {
      await api('extract/cloud/cancel', { token: preview.token });
      return;
    }
    pendingConsent = { token: preview.token, text: source.text, images: source.images };
    $('consentSummary').textContent =
      preview.provider + ' · Model ' + preview.model + ' · ' + preview.reason;
    $('consentDestination').textContent =
      'Destination: ' + preview.endpoint + ' · Approval valid for ' + preview.expiresIn + ' seconds';
    const userMessage = preview.payload.messages.find((m) => m.role === 'user');
    const content = userMessage.content;
    const textPart =
      typeof content === 'string'
        ? content
        : (content.find((part) => part.type === 'text')?.text ?? '');
    $('consentText').textContent = textPart;
    $('consentImages').replaceChildren();
    if (Array.isArray(content)) {
      for (const part of content) {
        if (part.type !== 'image_url') continue;
        const img = new Image();
        img.alt = 'Page image included in this one-time request';
        img.src = part.image_url.url;
        $('consentImages').append(img);
      }
    }
    proposal = null;
    $('proposal').hidden = true;
    $('consentSend').disabled = false;
    if (!consentDialog.open) consentDialog.showModal();
  } catch (err) {
    message(err);
  } finally {
    button.disabled = false;
  }
};

$('consentSend').onclick = async () => {
  const pending = pendingConsent;
  if (!pending) return;
  pendingConsent = null;
  $('consentCancel').disabled = $('consentSend').disabled = true;
  $('consentSend').textContent = 'Sending…';
  try {
    const result = await api('extract/cloud/send', {
      token: pending.token,
      text: pending.text,
      images: pending.images,
    });
    closeConsentDialog();
    proposeResult(result, 'OpenAI-compatible AI (' + cloudInfo.model + ')');
  } catch (err) {
    closeConsentDialog();
    $('advice').textContent =
      err.message + ' Your draft is unchanged — preview again to approve a fresh send.';
  } finally {
    $('consentCancel').disabled = $('consentSend').disabled = false;
    $('consentSend').textContent = 'Send once';
  }
};

function lines(id) {
  return $(id)
    .value.split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
$('draft').onsubmit = async (event) => {
  event.preventDefault();
  if (!draft || $('cancel').disabled) return;
  const { id, file, revision } = draft;
  const title = $('title').value.trim(),
    url = $('sourceUrl').value.trim();
  if (
    library.some(
      (item) =>
        item.file !== file &&
        (item.title.toLowerCase() === title.toLowerCase() || (url && item.url === url)),
    ) &&
    !confirm('A recipe with this title or link already exists. Save both?')
  )
    return;
  const save = $('draft').querySelector('.primary');
  save.disabled = $('cancel').disabled = $('draft').inert = true;
  save.textContent = 'Saving…';
  try {
    const recipe = await api('recipes', {
      id,
      file,
      revision,
      title,
      url,
      servings: $('servings').value === '' ? null : $('servings').valueAsNumber,
      photos: draft.photos,
      ingredients: lines('ingredients'),
      steps: lines('steps'),
      notes: $('notes').value,
    });
    clearDraft();
    detail(recipe);
    pollSync();
  } catch (err) {
    message(err);
  } finally {
    save.disabled = $('cancel').disabled = $('draft').inert = false;
    save.textContent = 'Save recipe';
  }
};

$('manual').onclick = () => review();
$('link').onclick = () => {
  $('web').hidden = !$('web').hidden;
  if (!$('web').hidden) $('url').focus();
};
async function prepare(load) {
  $('library').inert = true;
  $('progress').textContent = 'Preparing draft…';
  message(null);
  try {
    const source = await load();
    if (source) review(source);
  } catch (error) {
    message(error);
  } finally {
    $('library').inert = false;
    $('progress').textContent = '';
  }
}
$('web').onsubmit = (event) => {
  event.preventDefault();
  const url = $('url').value.trim();
  prepare(async () => ({ ...(await api('page', { url })), url }));
};

function canvas(width, height) {
  const result = document.createElement('canvas');
  result.width = Math.ceil(width);
  result.height = Math.ceil(height);
  const ctx = result.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, result.width, result.height);
  return ctx;
}
function jpeg(ctx) {
  return ctx.canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
}
async function photo(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
  const ctx = canvas(image.width * scale, image.height * scale);
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  image.close();
  return { images: [jpeg(ctx)] };
}
async function pdf(file) {
  const pdfjs = await import('./pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    useWasm: false,
    maxImageSize: 24000000,
  });
  try {
    const doc = await task.promise;
    let first = 1,
      last = doc.numPages;
    if (doc.numPages > 5) {
      const range = prompt(
        'This PDF has ' +
          doc.numPages +
          ' pages. Enter a page or range of up to five pages, e.g. 3-4.',
      );
      if (range === null) return null;
      const selected = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(range.trim());
      first = Number(selected?.[1]);
      last = Number(selected?.[2] || first);
      if (!first || first > last || last > doc.numPages || last - first >= 5) {
        throw new Error('Choose up to five consecutive pages within this PDF.');
      }
    }
    const images = [],
      parts = [];
    for (let i = first; i <= last; i++) {
      const page = await doc.getPage(i);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1600 / Math.max(size.width, size.height) });
      const ctx = canvas(viewport.width, viewport.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      images.push(jpeg(ctx));
      const content = await page.getTextContent();
      parts.push(
        content.items
          .map((item) => item.str + (item.hasEOL ? '\n' : ' '))
          .join('')
          .trim(),
      );
      page.cleanup();
    }
    return { text: parts.join('\n\n').trim().slice(0, 24000), images };
  } finally {
    await task.destroy();
  }
}
for (const kind of ['photo', 'pdf']) {
  $(kind).onclick = () => {
    const input = $('file');
    input.accept = kind === 'pdf' ? 'application/pdf' : 'image/jpeg,image/png,image/webp';
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      prepare(async () => {
        if (!input.accept.split(',').includes(file.type))
          throw new Error('Choose a PDF or a JPEG, PNG or WebP photo.');
        if (file.size > 10 * 1024 * 1024) throw new Error('Choose a file smaller than 10 MiB.');
        return kind === 'pdf' ? pdf(file) : photo(file);
      });
    };
    input.click();
  };
}

// ---- Food calendar & weekly menu ----
let mealplan = null;
let menuMode = 'week';
let menuWeekStart = null;
let menuMonthStart = null;
let menuNotice = '';
let pickerDate = null;
let pickerSelected = new Set();
let pickerOriginal = [];
let menuQueue = Promise.resolve();

const isoShift = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isoMonday = (iso) => {
  const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
  return isoShift(iso, -((dow + 6) % 7));
};
const dtAtMidday = (iso) => new Date(iso + 'T12:00:00Z');
const fmtShort = (iso) => dtAtMidday(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtLong = (iso) =>
  dtAtMidday(iso).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const fmtMonth = (iso) =>
  dtAtMidday(iso).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shiftMonthFirst = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

function openMenu() {
  if (!leaveDraft()) return;
  current = null;
  show('menu');
  menuNotice = '';
  menuQueue = menuQueue.then(loadMealplan);
}
$('tabMenu').onclick = openMenu;
$('tabCookbook').onclick = () => {
  if (leaveDraft()) home();
};

function baseMenuStatus() {
  const cal = mealplan?.calendar;
  if (!cal?.configured) return 'Saved locally';
  if (cal.status === 'synced') return 'Saved · Home Assistant calendar up to date';
  if (cal.status === 'error') return 'Saved locally · Calendar sync will retry. ' + cal.message;
  return 'Saved locally · Syncing with Home Assistant…';
}

function showMenuStatus() {
  $('menuStatus').classList.toggle('warning', mealplan.calendar.status === 'error');
  $('menuStatus').textContent = (menuNotice ? menuNotice + ' · ' : '') + baseMenuStatus();
}

setInterval(async () => {
  const currentPlan = mealplan;
  if (document.hidden || $('menu').hidden ||
      !['syncing', 'error'].includes(currentPlan?.calendar.status)) return;
  try {
    const status = await api('mealplan/calendar');
    if (currentPlan !== mealplan) return;
    mealplan.calendar = status;
    showMenuStatus();
  } catch {
    $('menuStatus').textContent = 'Saved locally · Waiting for Recipe Keeper…';
  }
}, 5000);

async function loadMealplan() {
  $('menu').inert = true;
  $('menuStatus').textContent = 'Loading menu…';
  try {
    const [plan, loaded] = await Promise.all([api('mealplan'), refresh()]);
    if (loaded === false) throw new Error('Could not load the cookbook. Reopen Food calendar to retry.');
    mealplan = plan;
    renderMenu();
  } catch (err) {
    $('menuStatus').textContent = 'Could not load the menu. Open Food calendar to retry.';
    if (!$('menu').hidden) message(err);
    return;
  }
  $('menu').inert = false;
}

function queueChange(change, notice = '') {
  menuQueue = menuQueue.then(async () => {
    message(null);
    menuNotice = '';
    $('menuStatus').textContent = 'Saving menu…';
    try {
      mealplan = await api('mealplan', change);
      menuNotice = notice;
      renderMenu();
      return true;
    } catch (err) {
      if (err.status === 409) await loadMealplan();
      else showMenuStatus();
      if ($('pickerDialog').open) {
        if (err.status === 409 && !$('menu').inert) {
          // Replay only this cook's changes on the new list for explicit review.
          const additions = [...pickerSelected].filter((file) => !pickerOriginal.includes(file));
          const removals = pickerOriginal.filter((file) => !pickerSelected.has(file));
          openPicker(pickerDate);
          for (const file of removals) pickerSelected.delete(file);
          for (const file of additions) {
            if (library.some((recipe) => recipe.file === file)) pickerSelected.add(file);
          }
          renderPickerList();
        }
        $('pickerError').textContent = err.message;
      } else message(err);
      return false;
    }
  });
  return menuQueue;
}

const planDialog = $('planDialog');
const planDate = $('planDate');
let planFile;
$('addToPlanner').onclick = async () => {
  const recipe = current;
  $('addToPlanner').disabled = true;
  try {
    const { today } = await api('mealplan');
    if ($('detail').hidden || current !== recipe) return;
    planFile = recipe.file;
    $('planRecipe').textContent = recipe.title;
    $('planError').textContent = '';
    planDate.min = isoShift(today, -90);
    planDate.value = today;
    $('addToPlanner').disabled = false;
    planDialog.showModal();
  } catch (err) {
    if (!$('detail').hidden && current === recipe) message(err);
  } finally {
    $('addToPlanner').disabled = false;
  }
};
$('planCancel').onclick = () => planDialog.close();
planDialog.oncancel = (event) => {
  if ($('planSave').disabled) event.preventDefault();
};
$('planForm').onsubmit = (event) => {
  event.preventDefault();
  if ($('planSave').disabled) return;
  const date = planDate.value;
  const file = planFile;
  planDate.disabled = $('planSave').disabled = $('planCancel').disabled = true;
  $('planError').textContent = '';
  menuQueue = menuQueue.then(async () => {
    mealplan = await api('mealplan', { add: { date, file } });
    menuNotice = '';
    renderMenu();
    $('planNotice').textContent = (mealplan.added ? 'Added to ' : 'Already on ') + fmtLong(date) +
      (mealplan.calendar?.status === 'error' ? ' · Saved locally; Home Assistant calendar sync failed.' : '');
    planDialog.close();
  }).catch((err) => {
    $('planError').textContent = err.message;
  }).finally(() => {
    planDate.disabled = $('planSave').disabled = $('planCancel').disabled = false;
  });
};

function filesOn(iso) {
  return (mealplan?.entries?.[iso] || []).map((x) => x.file);
}

function openPicker(iso) {
  if (!mealplan) return;
  pickerDate = iso;
  pickerOriginal = filesOn(iso);
  pickerSelected = new Set(pickerOriginal);
  $('pickerError').textContent = '';
  $('pickerTitle').textContent = 'Pick recipes for ' + fmtLong(iso);
  $('pickerSearch').value = '';
  renderPickerList();
  if (!$('pickerDialog').open) $('pickerDialog').showModal();
}

function renderPickerList() {
  const list = $('pickerList');
  list.replaceChildren();
  const term = $('pickerSearch').value.trim().toLowerCase();
  const missing = (mealplan.entries[pickerDate] || []).filter((r) => r.missing);
  for (const r of [...missing, ...library]) {
    if (![r.title, ...(r.ingredients || [])].join(' ').toLowerCase().includes(term)) continue;
    const label = document.createElement('label');
    label.className = 'picker-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = r.file;
    cb.checked = pickerSelected.has(r.file);
    cb.onchange = () => {
      if (cb.checked && pickerSelected.size >= 12) {
        cb.checked = false;
        $('pickerError').textContent = 'Choose up to 12 recipes. Untick one before adding another.';
        return;
      }
      $('pickerError').textContent = '';
      if (cb.checked) pickerSelected.add(r.file);
      else pickerSelected.delete(r.file);
      $('pickerCount').textContent = pickerSelected.size + ' selected';
    };
    if (r.photos?.length) {
      const img = new Image();
      img.src = imageSource(r.photos[0]);
      img.alt = '';
      label.append(img);
    }
    const text = document.createElement('span');
    text.className = 'picker-text';
    text.textContent = r.title;
    const small = document.createElement('small');
    small.textContent = r.missing
      ? 'Missing from cookbook · Untick to remove'
      : (r.servings ? 'Serves ' + r.servings + ' · ' : '') + r.ingredients.length + ' ingredients';
    text.append(small);
    label.append(cb, text);
    list.append(label);
  }
  if (!list.childElementCount) list.textContent = 'No matching recipes.';
  $('pickerCount').textContent = pickerSelected.size + ' selected';
}
$('pickerSearch').oninput = renderPickerList;
$('pickerCancel').onclick = () => $('pickerDialog').close();
$('pickerDialog').oncancel = (event) => {
  if ($('pickerSave').disabled) event.preventDefault();
};
$('pickerSave').onclick = async () => {
  if (!pickerDate || $('pickerSave').disabled) return;
  $('pickerSave').disabled = $('pickerCancel').disabled = $('pickerList').inert = $('pickerSearch').disabled = true;
  try {
    const saved = await queueChange({
      updates: { [pickerDate]: [...pickerSelected] },
      expected: { [pickerDate]: pickerOriginal },
    });
    if (saved) $('pickerDialog').close();
  } finally {
    $('pickerSave').disabled = $('pickerCancel').disabled = $('pickerList').inert = $('pickerSearch').disabled = false;
  }
};

function buildDayCard(iso) {
  const card = document.createElement('article');
  card.className = 'menu-day' + (iso === mealplan.today ? ' is-today' : '');
  card.dataset.date = iso;
  const head = document.createElement('div');
  head.className = 'menu-day-head';
  const weekday = dtAtMidday(iso).toLocaleDateString('en-AU', { weekday: 'long', timeZone: 'UTC' });
  head.append(element('strong', weekday), element('span', fmtShort(iso)));
  if (iso === mealplan.today) head.append(element('em', 'Today'));

  const items = document.createElement('div');
  items.className = 'menu-items';
  const list = mealplan.entries[iso] || [];
  if (!list.length) items.append(element('p', 'Nothing planned yet', 'menu-empty'));
  for (const item of list) {
    const row = document.createElement('div');
    row.className = 'menu-item' + (item.missing ? ' is-missing' : '');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'menu-open';
    if (item.photos?.length) {
      const img = new Image();
      img.src = imageSource(item.photos[0]);
      img.alt = '';
      open.append(img);
    }
    open.append(element('span', item.title));
    if (item.missing) open.append(element('small', 'not in library'));
    open.onclick = () => {
      const live = library.find((r) => r.file === item.file);
      if (live) detail(live);
      else message(new Error('This recipe is no longer in the library.'));
    };
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'menu-remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove ' + item.title + ' from ' + iso);
    remove.onclick = () => queueChange({ remove: { date: iso, file: item.file } });
    row.append(open, remove);
    items.append(row);
  }

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'menu-add';
  add.dataset.addDay = iso;
  add.textContent = '+ Add recipe';
  add.onclick = () => openPicker(iso);
  card.append(head, items, add);
  return card;
}

function buildMonthGrid() {
  const wrap = $('monthGrid');
  wrap.replaceChildren();
  const head = document.createElement('div');
  head.className = 'menu-cal-head';
  for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) head.append(element('span', d));
  const grid = document.createElement('div');
  grid.className = 'menu-cal-grid';
  const start = isoMonday(menuMonthStart);
  const monthPrefix = menuMonthStart.slice(0, 7);
  for (let i = 0; i < 42; i++) {
    const iso = isoShift(start, i);
    const cell = document.createElement('div');
    cell.className =
      'cal-cell' +
      (iso.slice(0, 7) !== monthPrefix ? ' other-month' : '') +
      (iso === mealplan.today ? ' is-today' : '');
    cell.dataset.date = iso;
    const top = document.createElement('div');
    top.className = 'cal-top';
    const num = document.createElement('button');
    num.type = 'button';
    num.className = 'cal-day-num';
    num.append(element('span', fmtShort(iso), 'mobile-date'),
      element('span', String(Number(iso.slice(8, 10))), 'desktop-date'));
    num.setAttribute('aria-label', 'Add recipes on ' + iso);
    num.onclick = () => openPicker(iso);
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'cal-add';
    plus.textContent = '+';
    plus.setAttribute('aria-label', 'Pick recipes on ' + iso);
    plus.onclick = () => openPicker(iso);
    top.append(num, plus);
    cell.append(top);
    const chips = document.createElement('div');
    chips.className = 'cal-chips';
    const items = mealplan.entries[iso] || [];
    for (const item of items.slice(0, 4)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'menu-chip';
      chip.textContent = item.title;
      chip.title = item.title;
      chip.onclick = () => {
        const live = library.find((r) => r.file === item.file);
        if (live) detail(live);
        else openPicker(iso);
      };
      chips.append(chip);
    }
    if (items.length > 4) {
      const more = element('button', '+' + (items.length - 4) + ' more', 'menu-chip');
      more.onclick = () => openPicker(iso);
      chips.append(more);
    }
    cell.append(chips);
    grid.append(cell);
  }
  wrap.append(head, grid);
}

function renderMenu() {
  if (!mealplan) return;
  if (!menuWeekStart) menuWeekStart = isoMonday(mealplan.today);
  if (!menuMonthStart) menuMonthStart = mealplan.today.slice(0, 8) + '01';
  $('modeWeek').setAttribute('aria-pressed', String(menuMode === 'week'));
  $('modeMonth').setAttribute('aria-pressed', String(menuMode === 'month'));
  $('weekGrid').hidden = menuMode !== 'week';
  $('monthGrid').hidden = menuMode !== 'month';
  $('quickAssignBar').hidden = menuMode !== 'week';
  $('copyWeekNext').hidden = menuMode !== 'week';

  if (menuMode === 'week') {
    const endIso = isoShift(menuWeekStart, 6);
    const range =
      menuWeekStart.slice(0, 4) === endIso.slice(0, 4)
        ? fmtShort(menuWeekStart) + ' – ' + fmtShort(endIso) + ' ' + endIso.slice(0, 4)
        : fmtShort(menuWeekStart) + ' ' + menuWeekStart.slice(0, 4) + ' – ' + fmtShort(endIso) + ' ' + endIso.slice(0, 4);
    $('menuPeriodLabel').textContent = 'Week of ' + range;
    const grid = $('weekGrid');
    grid.replaceChildren();
    for (let i = 0; i < 7; i++) grid.append(buildDayCard(isoShift(menuWeekStart, i)));
  } else {
    $('menuPeriodLabel').textContent = fmtMonth(menuMonthStart);
    buildMonthGrid();
  }

  const select = $('quickRecipe');
  const prev = select.value;
  select.replaceChildren();
  for (const r of library) {
    const opt = element('option', r.title);
    opt.value = r.file;
    select.append(opt);
  }
  if (library.some((r) => r.file === prev)) select.value = prev;

  const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  document.querySelectorAll('.quick-day').forEach((btn, i) => {
    const iso = isoShift(menuWeekStart, i);
    btn.disabled = !select.value;
    btn.title = 'Add selected recipe to ' + dayLabels[i] + ' ' + fmtShort(iso);
  });
  showMenuStatus();
}

$('modeWeek').onclick = () => {
  menuMode = 'week';
  renderMenu();
};
$('modeMonth').onclick = () => {
  menuMode = 'month';
  renderMenu();
};
$('menuPrev').onclick = () => {
  if (menuMode === 'week') menuWeekStart = isoShift(menuWeekStart, -7);
  else menuMonthStart = shiftMonthFirst(menuMonthStart, -1);
  renderMenu();
};
$('menuNext').onclick = () => {
  if (menuMode === 'week') menuWeekStart = isoShift(menuWeekStart, 7);
  else menuMonthStart = shiftMonthFirst(menuMonthStart, 1);
  renderMenu();
};
$('menuToday').onclick = () => {
  if (!mealplan) return;
  menuWeekStart = isoMonday(mealplan.today);
  menuMonthStart = mealplan.today.slice(0, 8) + '01';
  renderMenu();
};
document.querySelectorAll('.quick-day').forEach((btn, i) => {
  btn.onclick = () => {
    const f = $('quickRecipe').value;
    if (!f || !mealplan) return;
    const iso = isoShift(menuWeekStart, i);
    queueChange({ add: { date: iso, file: f } });
  };
});
$('copyWeekNext').onclick = () => {
  if (mealplan) queueChange({ copyWeek: menuWeekStart }, 'Copied week to next week');
};

home();
