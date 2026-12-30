import { resolveLang, t } from './i18n.js';

const T = window.__TAURI__;
const $ = (id) => document.getElementById(id);
// Language and pet come from the pet window, which owns the settings.
let lang = resolveLang('auto', navigator.language);
let pet = 'desktchi';
let current = null; // last settings-current payload
const tr = (key, vars) => t(lang, key, vars, pet);

const form = $('form');
const FIELDS = ['maxHours', 'breakMinutes', 'hatchMinutes', 'remindMinutes'];
const icsInput = form.elements.icsUrl;
const icsError = $('ics-error');
const removeIcs = $('remove-ics');
const errorEl = $('s-error');
const savedEl = $('saved');
const recordBtn = $('record');

function applyText() {
  document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
  document.title = tr('s.title');
  document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = tr(el.dataset.t); });
  document.querySelectorAll('.step button').forEach((b) => {
    b.setAttribute('aria-label', tr(b.dataset.step === '1' ? 's.more' : 's.less'));
  });
  showRecording(recording);
  showSummaries();
}

// ---- The pet's drawing, from the pet window's own page ----
async function loadPetArt() {
  try {
    // Relative to settings.css, so it also works in the demo, which serves src/ from app/.
    const base = document.querySelector('link[href$="settings.css"]').href;
    const res = await fetch(new URL('index.html', base));
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const art = [...doc.querySelectorAll('#pet > svg')].map((n) => document.importNode(n, true));
    $('pet-art').replaceChildren(...art);
  } catch {
    // The hero works without the drawing.
  }
}

function showPetArt(hatched) {
  const box = $('pet-art');
  box.dataset.pet = pet;
  box.classList.toggle('idle', hatched);
  box.classList.toggle('egg', !hatched);
  box.classList.toggle('recording', recording);
  document.body.dataset.pet = pet;
}

function greeting() {
  const h = new Date().getHours();
  const greet = tr(h < 12 ? 's.hello.morning' : h < 18 ? 's.hello.afternoon' : 's.hello.evening');
  const name = current?.settings.myName?.trim();
  return name ? tr('s.helloName', { greet, name }) : greet;
}

// ---- Closed sections show the current values ----
const optionText = (select) => select.selectedOptions[0]?.textContent ?? '';
function showSummaries() {
  if (!current) return;
  const f = form.elements;
  const petName = f.pet.value === 'caramelo' ? 'Caramelo' : 'Desktchi';
  $('sum-pet').textContent = `${petName} · ${optionText(f.language)}`;
  $('sum-breaks').textContent = tr('s.sum.breaks', { h: f.maxHours.value, m: f.breakMinutes.value });
  const { calendarLinked, calendarError } = current.status;
  $('sum-calendar').textContent = calendarError
    ? tr('s.sum.calendarError')
    : calendarLinked ? tr('s.sum.calendar', { n: f.remindMinutes.value }) : tr('s.sum.noCalendar');
  $('sum-help').textContent = `${tr(`s.sum.help.${f.help.value}`)} · ${tr('s.sum.hours', { start: f.workStart.value, end: f.workEnd.value })}`;
  const model = f.notesModel.value[0].toUpperCase() + f.notesModel.value.slice(1);
  const saved = tokens.length ? tokens.join(', ') : tr('s.noTokens');
  $('sum-conn').textContent = `${f.embedModel.value.trim() ? tr('s.sum.meaning') : tr('s.sum.words')} · ${saved}`;
  $('sum-notes').textContent = tr(f.notes.checked ? 's.sum.notesOn' : 's.sum.notesOff', { model });
}

// ---- Messages from the pet window ----
let editing = false; // a text field with unsaved typing: do not overwrite it
form.addEventListener('input', (e) => { if (e.target.type === 'text') editing = true; });

T.event.listen('settings-current', ({ payload }) => {
  current = payload;
  const changed = payload.settings.lang !== lang || payload.settings.pet !== pet;
  lang = payload.settings.lang;
  pet = payload.settings.pet;
  const s = payload.settings;
  const f = form.elements;
  for (const k of FIELDS) if (document.activeElement !== f[k]) f[k].value = s[k];
  f.notes.checked = s.notes;
  f.notesModel.value = s.notesModel;
  f.keepAudio.checked = s.keepAudio;
  f.pet.value = s.pet;
  f.language.value = s.language;
  f.summary.value = s.summary;
  f.openWith.value = s.openWith;
  if (!editing) f.embedModel.value = s.embedModel ?? '';
  f.help.value = s.help;
  for (const k of ['workStart', 'workEnd']) if (document.activeElement !== f[k]) f[k].value = s[k];
  if (!editing) {
    f.ollamaModel.value = s.ollamaModel;
    f.myName.value = s.myName;
  }
  if (changed) applyText();
  showPetArt(payload.status.hatched);
  $('hello').textContent = greeting();
  $('s-egg').textContent = payload.status.egg;
  $('s-active').textContent = payload.status.active;
  $('s-meeting').textContent = payload.status.nextMeeting;
  icsInput.placeholder = tr(payload.status.calendarLinked ? 's.icsSaved' : 's.icsPlaceholder');
  removeIcs.hidden = !payload.status.calendarLinked;
  errorEl.hidden = !payload.status.calendarError;
  errorEl.textContent = payload.status.calendarError ? tr('s.calendarError', { error: payload.status.calendarError }) : '';
  showSummary();
  showSummaries();
  if (!modelTimer) showModel();
});

// ---- Saved right away; secrets (calendar link, API key) only with their own button ----
const saveSettings = () => T.event.emit('settings-save', {
  ...Object.fromEntries(FIELDS.map((k) => [k, form.elements[k].value])),
  notes: form.elements.notes.checked,
  notesModel: form.elements.notesModel.value,
  keepAudio: form.elements.keepAudio.checked,
  pet: form.elements.pet.value,
  language: form.elements.language.value,
  summary: form.elements.summary.value,
  openWith: form.elements.openWith.value,
  embedModel: form.elements.embedModel.value.trim(),
  ollamaModel: form.elements.ollamaModel.value.trim(),
  help: form.elements.help.value,
  myName: form.elements.myName.value.trim(),
  workStart: form.elements.workStart.value,
  workEnd: form.elements.workEnd.value,
});

let savedTimer;
function flash(text) {
  clearTimeout(savedTimer);
  savedEl.textContent = text;
  savedEl.classList.add('done');
  savedTimer = setTimeout(() => {
    savedEl.textContent = tr('s.autosave');
    savedEl.classList.remove('done');
  }, 2000);
}

const SECRET = new Set(['icsUrl', 'claudeKey', '']);
form.addEventListener('change', async (e) => {
  if (SECRET.has(e.target.name)) return;
  editing = false;
  saveSettings();
  showSummaries();
  flash(tr('s.saved'));
  if (e.target.name === 'notes' || e.target.name === 'notesModel') {
    const s = await showModel();
    if (form.elements.notes.checked && s && !s.downloaded && !s.downloading) downloadModel();
  }
});
form.addEventListener('submit', (e) => e.preventDefault());

// − and + next to each number. The input itself still takes arrow keys and typing.
document.querySelectorAll('.step').forEach((box) => {
  const input = box.querySelector('input');
  box.querySelectorAll('button').forEach((b) => {
    b.tabIndex = -1; // the input is the one keyboard stop
    b.addEventListener('click', () => {
      const by = Number(box.dataset.by ?? input.step ?? 1) * Number(b.dataset.step);
      const min = input.min === '' ? -Infinity : Number(input.min);
      const max = input.max === '' ? Infinity : Number(input.max);
      const next = Math.min(max, Math.max(min, Math.round(((Number(input.value) || 0) + by) * 10) / 10));
      if (next === Number(input.value)) return;
      input.value = next;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
});

// ---- Calendar link ----
function showIcsError(text) {
  icsError.textContent = text;
  icsError.hidden = !text;
  icsInput.setAttribute('aria-invalid', String(!!text));
}
icsInput.addEventListener('input', () => showIcsError(''));

async function saveIcs() {
  const url = icsInput.value.trim();
  if (!url) return;
  try {
    await T.core.invoke('set_ics_url', { url });
  } catch (err) {
    showIcsError(String(err));
    icsInput.focus();
    return;
  }
  icsInput.value = '';
  showIcsError('');
  T.event.emit('pet-command', 'refresh-calendar');
  flash(tr('s.saved'));
}
$('save-ics').addEventListener('click', saveIcs);
icsInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveIcs(); });

removeIcs.addEventListener('click', async () => {
  try {
    await T.core.invoke('set_ics_url', { url: '' });
  } catch (err) {
    showIcsError(String(err));
    return;
  }
  showIcsError('');
  T.event.emit('pet-command', 'refresh-calendar');
  flash(tr('s.icsRemoved'));
});

// ---- Summary model and the Claude key ----
const claudeKeyStatus = $('claude-key-status');
async function showSummary() {
  const choice = form.elements.summary.value;
  document.querySelectorAll('[data-summary]').forEach((el) => { el.hidden = el.dataset.summary !== choice; });
  if (choice === 'claude') {
    const saved = await T.core.invoke('has_claude_key').catch(() => false);
    claudeKeyStatus.textContent = tr(saved ? 's.keySaved' : 's.keyMissing');
  }
}
form.elements.summary.addEventListener('change', showSummary);

async function saveKey() {
  const key = form.elements.claudeKey.value.trim();
  if (!key) return;
  try {
    await T.core.invoke('set_claude_key', { key });
  } catch (err) {
    claudeKeyStatus.textContent = String(err);
    form.elements.claudeKey.focus();
    return;
  }
  form.elements.claudeKey.value = '';
  showSummary();
  flash(tr('s.saved'));
}
$('save-key').addEventListener('click', saveKey);
form.elements.claudeKey.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveKey(); });

// ---- Tokens for links in Improve: only in the keychain, never read back ----
let tokens = [];
async function showTokens() {
  tokens = (await T.core.invoke('token_status').catch(() => [])) ?? [];
  $('token-status').textContent = tokens.length ? tr('s.tokensSaved', { list: tokens.join(', ') }) : tr('s.noTokens');
  showSummaries();
}
document.querySelectorAll('[data-save-token]').forEach((b) => b.addEventListener('click', async () => {
  const input = document.querySelector(`[data-token="${b.dataset.saveToken}"]`);
  try {
    await T.core.invoke('set_token', { service: b.dataset.saveToken, token: input.value.trim() });
  } catch (err) {
    $('token-status').textContent = String(err);
    input.focus();
    return;
  }
  input.value = '';
  flash(tr('s.saved'));
  showTokens();
}));
showTokens();

// ---- Transcription model ----
const modelStatus = $('model-status');
const downloadBtn = $('download-model');
let modelTimer;
const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`;

async function showModel() {
  clearTimeout(modelTimer);
  modelTimer = undefined;
  let s;
  try {
    s = await T.core.invoke('model_status', { size: form.elements.notesModel.value });
  } catch (err) {
    modelStatus.textContent = String(err);
    return s;
  }
  downloadBtn.hidden = s.downloaded || s.downloading;
  if (s.downloading) {
    modelStatus.textContent = s.total ? tr('s.downloadingOf', { done: mb(s.done), total: mb(s.total) }) : tr('s.downloading');
    modelTimer = setTimeout(showModel, 1000);
  } else {
    modelStatus.textContent = tr(s.downloaded ? 's.modelReady' : 's.modelLater');
  }
  return s;
}

async function downloadModel() {
  const download = T.core.invoke('download_model', { size: form.elements.notesModel.value });
  setTimeout(showModel, 300); // after Rust marks the download as started
  try {
    await download;
  } catch (err) {
    modelStatus.textContent = String(err);
    downloadBtn.hidden = false;
    return;
  }
  showModel();
}
downloadBtn.addEventListener('click', downloadModel);

// ---- Notes folder: picked in a system dialog opened by Rust ----
const notesDir = $('notes-dir');
const showNotesDir = (p) => p.then((dir) => { notesDir.textContent = dir; }).catch((err) => { notesDir.textContent = String(err); });
$('choose-notes-dir').addEventListener('click', () => showNotesDir(T.core.invoke('choose_notes_dir')));
$('reset-notes-dir').addEventListener('click', () => showNotesDir(T.core.invoke('reset_notes_dir')));
showNotesDir(T.core.invoke('get_notes_dir'));

// ---- Record now / Stop: the pet window does the recording, so the button only asks it ----
let recording = false;
let recSeconds = 0;
let recTimer;
const clock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function showRecording(on, title) {
  recording = on;
  document.body.classList.toggle('recording', on);
  $('record-label').textContent = tr(on ? 's.stopRecording' : 's.record');
  recordBtn.setAttribute('aria-pressed', String(on));
  $('pet-art').classList.toggle('recording', on);
  clearInterval(recTimer);
  if (on) {
    if (title !== undefined) $('rec-title').textContent = tr('s.recordingTitle', { title: title || tr('notes.quickTitle') });
    $('rec-time').textContent = clock(recSeconds);
    recTimer = setInterval(() => { $('rec-time').textContent = clock(++recSeconds); }, 1000);
  }
}
async function syncRecording() {
  const s = await T.core.invoke('recording_status').catch(() => null);
  recSeconds = s?.seconds ?? 0;
  showRecording(Boolean(s?.recording), s?.title ?? '');
}
recordBtn.addEventListener('click', () => T.event.emit('pet-command', recording ? 'stop-recording' : 'record-now'));
T.event.listen('recording-changed', () => syncRecording());

// ---- Test buttons, new egg, quit ----
document.querySelectorAll('[data-command]').forEach((b) => {
  b.addEventListener('click', () => T.event.emit('pet-command', b.dataset.command));
});
$('see-notes').addEventListener('click', () => T.core.invoke('show_notes', { file: null }));
$('new-egg').addEventListener('click', () => $('new-egg-dialog').showModal());
$('quit').addEventListener('click', () => T.core.invoke('quit'));
T.app.getVersion().then((v) => { $('version').textContent = `Desktchi ${v}`; });

// ---- Window ----
const win = T.window.getCurrentWindow();
let open = false;
win.onCloseRequested((e) => {
  e.preventDefault();
  open = false;
  // Drop unsaved secrets, so they never stay in a hidden window.
  editing = false;
  icsInput.value = '';
  form.elements.claudeKey.value = '';
  document.querySelectorAll('[data-token]').forEach((i) => { i.value = ''; });
  showIcsError('');
  win.hide();
});
win.onFocusChanged(({ payload: focused }) => {
  if (!focused) return;
  open = true;
  T.event.emit('settings-request');
  syncRecording();
});
setInterval(() => { if (open) T.event.emit('settings-request'); }, 5000);

applyText();
loadPetArt();
syncRecording();
T.event.emit('settings-request');
