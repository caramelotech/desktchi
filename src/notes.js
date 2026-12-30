// Notes window (`notes`): the list of meeting notes, one note's summary or transcript, and
// "Improve" to write the summary again in a format. The pet window owns the settings; this
// window asks for them like the settings window does. Note text is untrusted: textContent only.
import { resolveLang, locale, t } from './i18n.js';
import { dayGroup, diagram, parseNote, relatedNotes, summaryText } from './notedoc.js';

const T = window.__TAURI__;
const $ = (id) => document.getElementById(id);
let lang = resolveLang('auto', navigator.language);
let pet = 'desktchi';
let settings = { summary: 'off', ollamaModel: '', openWith: 'obsidian' };
const tr = (key, vars) => t(lang, key, vars, pet);

let notes = [];
let current = null; // { file, note }
let format = 'general';
let length = 'normal';
let busy = false;
let agents = [];
let folder = null; // { id, name } from choose_context_folder
const chosen = new Set(); // related notes marked for Improve

const el = (tag, props = {}, ...children) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
};

function applyText() {
  document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
  document.title = tr('n.title');
  document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = tr(e.dataset.t); });
  $('search').placeholder = tr('n.search');
  $('request').placeholder = tr('n.request');
  $('open').textContent = tr(`n.open.${settings.openWith}`);
  showRecording(recording);
  renderWriters();
  renderList();
  if (current) renderNote();
}

// ---- Settings from the pet window ----
T.event.listen('settings-current', ({ payload }) => {
  const s = payload.settings;
  const changed = s.lang !== lang || s.pet !== pet || s.openWith !== settings.openWith;
  settings = s;
  lang = s.lang;
  pet = s.pet;
  if (changed) applyText();
  else renderWriters();
});

// ---- List ----
const GROUPS = ['today', 'yesterday', 'week', 'older'];
const initials = (name) => name.split(/[\s,]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const shown = notes.filter((n) => !q || [n.title, n.date, ...n.attendees].some((s) => s.toLowerCase().includes(q)));
  const list = $('list');
  list.replaceChildren();
  for (const g of GROUPS) {
    const items = shown.filter((n) => dayGroup(n.date) === g);
    if (!items.length) continue;
    list.append(el('p', { className: 'day', textContent: tr(`n.${g}`) }));
    for (const n of items) {
      const sub = [g === 'today' || g === 'yesterday' ? n.start : shortDate(n.date), n.attendees.join(', ')].filter(Boolean).join(' · ');
      const b = el('button', { type: 'button', className: 'item' }, el('b', { textContent: n.title }), el('span', { textContent: sub }));
      b.setAttribute('aria-current', String(current?.file === n.file));
      b.addEventListener('click', () => openNote(n.file));
      list.append(b);
    }
  }
  const empty = $('list-empty');
  empty.hidden = shown.length > 0;
  empty.textContent = tr(notes.length ? 'n.noMatch' : 'n.empty');
}
$('search').addEventListener('input', renderList);
$('search').addEventListener('keydown', (e) => { if (e.key === 'Enter') deepSearch(); });

// "What did we say about X?": inside every note, by meaning when an embeddings model is set.
async function deepSearch() {
  const query = $('search').value.trim();
  if (!query) return;
  const list = $('results-list');
  list.replaceChildren(el('li', { className: 'muted', textContent: tr('n.searching') }));
  $('results').hidden = false;
  $('list').hidden = true;
  let hits = [];
  try {
    hits = await T.core.invoke('search_notes', { query, embedModel: settings.embedModel ?? '' });
  } catch (err) {
    list.replaceChildren(el('li', { className: 'muted', textContent: String(err) }));
    return;
  }
  list.replaceChildren();
  if (!hits.length) list.append(el('li', { className: 'muted', textContent: tr('n.noHits') }));
  for (const h of hits) {
    const b = el('button', { type: 'button' }, el('b', { textContent: `${h.title} · ${shortDate(h.date)}` }), el('span', { textContent: h.text }));
    b.addEventListener('click', async () => {
      await openNote(h.file);
      if (h.at !== null) jumpTo(h.at);
    });
    list.append(el('li', {}, b));
  }
}
$('close-results').addEventListener('click', () => {
  $('results').hidden = true;
  $('list').hidden = false;
});

const shortDate = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale(lang), { weekday: 'short', day: 'numeric', month: 'short' });
};

async function loadList() {
  notes = await T.core.invoke('list_notes').catch(() => []);
  renderList();
}

// ---- One note ----
async function openNote(file) {
  let md;
  try {
    md = await T.core.invoke('read_note', { file });
  } catch (err) {
    setStatus(String(err), true);
    return;
  }
  const first = current?.file !== file;
  current = { file, note: parseNote(md) };
  if (first) {
    format = current.note.props.resumo_formato ?? 'general';
    length = 'normal';
    $('request').value = '';
    $('links').value = '';
    chosen.clear();
    setStatus('');
    selectTab('summary', false);
  }
  renderNote();
  renderList();
}

function renderNote() {
  const { note } = current;
  $('pick').hidden = true;
  $('note').hidden = false;
  $('title').textContent = note.title;
  const meta = $('meta');
  meta.replaceChildren();
  const last = note.transcript.at(-1)?.at;
  const when = [note.props.data && shortDate(note.props.data), note.props.inicio, last ? tr('n.duration', { n: Math.max(1, Math.round(last / 60)) }) : ''];
  meta.append(el('span', { textContent: when.filter(Boolean).join(' · ') }));
  for (const p of note.props.participantes) meta.append(el('span', { className: 'person' }, el('i', { textContent: initials(p) }), p));
  $('by').textContent = note.props.resumo_por ? tr('n.by', { by: note.props.resumo_por }) : '';
  renderSummary(note);
  renderTranscript(note);
  document.querySelectorAll('[data-format]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.format === format)));
  document.querySelectorAll('[data-format]').forEach((b) => { b.tabIndex = b.dataset.format === format ? 0 : -1; });
  document.querySelectorAll('[data-length]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.length === length)));
  renderRelated();
}

// ---- Context: other meetings, links, a folder, and who writes ----
function renderRelated() {
  const box = $('related');
  box.replaceChildren();
  const item = notes.find((n) => n.file === current.file) ?? { file: current.file, title: current.note.title, attendees: current.note.props.participantes };
  const suggested = relatedNotes(item, notes, settings.myName ?? '');
  // Notes picked from a search stay listed even when not suggested.
  const extra = notes.filter((n) => chosen.has(n.file) && !suggested.includes(n));
  for (const n of [...suggested, ...extra]) {
    const box2 = el('input', { type: 'checkbox', checked: chosen.has(n.file) });
    box2.addEventListener('change', () => { if (box2.checked) chosen.add(n.file); else chosen.delete(n.file); contextSummary(); });
    box.append(el('label', {}, box2, el('span', { textContent: n.title }), el('small', { textContent: shortDate(n.date) })));
  }
  if (!box.children.length) box.append(el('small', { className: 'muted', textContent: tr('n.noRelated') }));
  contextSummary();
}

function contextSummary() {
  const links = $('links').value.split('\n').filter((l) => l.trim()).length;
  const parts = [];
  if (chosen.size) parts.push(tr('n.ctxMeetings', { n: chosen.size }));
  if (links) parts.push(tr('n.ctxLinks', { n: links }));
  if (folder) parts.push(folder.name);
  if ($('writer').value.startsWith('agent:')) parts.push($('writer').selectedOptions[0]?.textContent ?? '');
  $('context-sum').textContent = parts.join(' · ');
}
$('links').addEventListener('input', contextSummary);

function renderWriters() {
  const sel = $('writer');
  const keep = sel.value;
  sel.replaceChildren();
  const base = settings.summary === 'ollama' ? `Ollama · ${settings.ollamaModel}` : settings.summary === 'claude' ? 'Claude API' : tr('n.noWriter');
  sel.append(el('option', { value: '', textContent: tr('n.writerSettings', { name: base }) }));
  for (const a of agents) sel.append(el('option', { value: `agent:${a.id}`, textContent: tr('n.writerAgent', { name: a.name }) }));
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : '';
  showWriterHelp();
}
function showWriterHelp() {
  $('writer-help').textContent = tr($('writer').value ? 'n.agentHelp' : 'n.settingsHelp');
  contextSummary();
}
$('writer').addEventListener('change', showWriterHelp);

$('choose-folder').addEventListener('click', async () => {
  try {
    const picked = await T.core.invoke('choose_context_folder');
    if (picked) folder = picked;
  } catch (err) {
    setStatus(String(err), true);
  }
  $('folder-name').textContent = folder?.name ?? '';
  $('clear-folder').hidden = !folder;
  contextSummary();
});
$('clear-folder').addEventListener('click', () => {
  folder = null;
  $('folder-name').textContent = '';
  $('clear-folder').hidden = true;
  contextSummary();
});

function renderSummary(note) {
  const box = $('summary');
  box.replaceChildren();
  const sections = note.sections.filter((s) => s.blocks.length);
  if (!sections.some((s) => s.title)) box.append(el('p', { className: 'empty', textContent: tr('n.noSummary') }));
  for (const s of sections) {
    box.append(el('h2', { textContent: s.title || tr('n.yourNotes') }));
    for (const b of s.blocks) {
      if (b.type === 'p') box.append(el('p', { textContent: b.text }));
      if (b.type === 'empty') box.append(el('p', { className: 'empty', textContent: b.text }));
      if (b.type === 'list') box.append(list(b.items));
      if (b.type === 'code' && b.lang === 'mermaid') box.append(flow(b.text));
    }
  }
}

function list(items) {
  const tasks = items.some((i) => i.done !== null);
  const ul = el('ul', { className: tasks ? 'tasks' : '' });
  for (const i of items) {
    const li = el('li');
    if (i.done !== null) {
      // Read-only here: the checkbox is in the Markdown file, edited in Obsidian.
      const box = el('input', { type: 'checkbox', checked: i.done, disabled: true });
      box.setAttribute('aria-label', tr(i.done ? 'n.taskDone' : 'n.taskOpen'));
      li.append(box);
    }
    const text = el('span', { textContent: i.text });
    if (i.owner) text.append(el('span', { className: 'owner', textContent: ` · ${i.owner}` }));
    if (i.at !== null) {
      const time = clock(i.at);
      const cite = el('button', { type: 'button', className: 'cite', textContent: time });
      cite.setAttribute('aria-label', tr('n.at', { time }));
      cite.addEventListener('click', () => jumpTo(i.at));
      text.append(cite);
    }
    li.append(text);
    ul.append(li);
  }
  return ul;
}

function flow(code) {
  const { edges, loose } = diagram(code);
  const box = el('div', { className: 'flow' });
  for (const e of edges) {
    const row = el('div', {}, el('span', { className: 'node', textContent: e.from }), el('span', { className: 'arrow', textContent: e.label ? `→ ${e.label} →` : '→' }), el('span', { className: 'node', textContent: e.to }));
    box.append(row);
  }
  if (loose.length) box.append(el('div', {}, ...loose.map((l) => el('span', { className: 'node', textContent: l }))));
  box.append(el('small', { className: 'muted', textContent: tr('n.diagramHelp') }));
  return box;
}

const clock = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':').replace(/^00:/, '');

function renderTranscript(note) {
  const ol = $('transcript');
  ol.replaceChildren();
  if (!note.transcript.length) ol.append(el('li', {}, el('span', { className: 'empty', textContent: tr('n.noTranscript') })));
  for (const line of note.transcript) {
    const li = el('li', {}, el('time', { textContent: line.time }), el('span', { textContent: line.text }));
    li.dataset.at = line.at;
    ol.append(li);
  }
}

function jumpTo(at) {
  selectTab('transcript', true);
  const lines = [...$('transcript').children];
  lines.forEach((l) => l.classList.remove('hl'));
  const line = lines.find((l) => Number(l.dataset.at) === at);
  if (!line) return;
  line.classList.add('hl');
  line.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// ---- Tabs (arrow keys move between them, as in any tab list) ----
function selectTab(name, focus) {
  for (const n of ['summary', 'transcript']) {
    const tab = $(`tab-${n}`);
    const on = n === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`panel-${n}`).hidden = !on;
    if (on && focus) tab.focus();
  }
}
$('tab-summary').addEventListener('click', () => selectTab('summary', false));
$('tab-transcript').addEventListener('click', () => selectTab('transcript', false));
document.querySelector('.tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  selectTab($('tab-summary').getAttribute('aria-selected') === 'true' ? 'transcript' : 'summary', true);
});

// ---- Copy and open ----
$('copy').addEventListener('click', async () => {
  if (!current) return;
  const text = summaryText(current.note);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = el('textarea', { value: text });
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  setStatus(tr('n.copied'));
});

$('open').addEventListener('click', async () => {
  if (!current) return;
  try {
    const used = await T.core.invoke('open_note', { file: current.file, with: settings.openWith });
    if (settings.openWith === 'obsidian' && used !== 'obsidian') setStatus(tr('notes.notInVault'));
  } catch (err) {
    setStatus(String(err), true);
  }
});

// ---- Improve ----
function setStatus(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

const formats = [...document.querySelectorAll('[data-format]')];
formats.forEach((b, i) => {
  b.addEventListener('click', () => { format = b.dataset.format; renderNote(); });
  // A radio group: arrow keys move the choice.
  b.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = formats[(i + step + formats.length) % formats.length];
    format = next.dataset.format;
    renderNote();
    next.focus();
  });
});
document.querySelectorAll('[data-length]').forEach((b) => b.addEventListener('click', () => {
  length = length === b.dataset.length ? 'normal' : b.dataset.length;
  renderNote();
}));

$('ask').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!current || busy) return;
  const agent = $('writer').value.replace(/^agent:/, '');
  if (settings.summary === 'off' && !agent) {
    setStatus(tr('n.noProvider'), true);
    return;
  }
  const by = agent ? $('writer').selectedOptions[0].textContent : settings.summary === 'ollama' ? `Ollama · ${settings.ollamaModel}` : 'Claude';
  busy = true;
  $('improve').disabled = true;
  $('ask').setAttribute('aria-busy', 'true');
  setStatus(tr('n.working', { by }));
  try {
    const skipped = await T.core.invoke('summarize_note', {
      file: current.file,
      provider: settings.summary,
      ollamaModel: settings.ollamaModel,
      ask: { format, length, request: $('request').value.trim() },
      context: {
        related: [...chosen],
        links: $('links').value.split('\n').map((l) => l.trim()).filter(Boolean),
        folder: folder?.id ?? null,
        agent: agent || null,
      },
    });
    await openNote(current.file);
    selectTab('summary', false);
    setStatus(skipped.length ? `${tr('n.improved')} ${skipped.join(' ')}` : tr('n.improved'));
  } catch (err) {
    setStatus(String(err), true);
  } finally {
    busy = false;
    $('improve').disabled = false;
    $('ask').removeAttribute('aria-busy');
  }
});

// ---- Record now / Stop: the pet window records ----
let recording = false;
function showRecording(on) {
  recording = on;
  document.body.classList.toggle('recording', on);
  $('record-label').textContent = tr(on ? 's.stopRecording' : 's.record');
  $('record').setAttribute('aria-pressed', String(on));
}
$('record').addEventListener('click', () => T.event.emit('pet-command', recording ? 'stop-recording' : 'record-now'));
T.event.listen('recording-changed', ({ payload }) => showRecording(payload === true));

// ---- Window ----
T.event.listen('notes-changed', async () => {
  await loadList();
  if (current && !busy) openNote(current.file);
});
T.event.listen('notes-show', async ({ payload: file }) => {
  T.event.emit('settings-request');
  await loadList();
  if (file) openNote(file);
  else if (!current && notes[0]) openNote(notes[0].file);
});
const win = T.window.getCurrentWindow();
win.onCloseRequested((e) => {
  e.preventDefault();
  win.hide();
});

applyText();
T.core.invoke('recording_status').then((s) => showRecording(Boolean(s?.recording))).catch(() => {});
T.event.emit('settings-request');
loadList();
T.core.invoke('list_agents').then((a) => { agents = a; renderWriters(); }).catch(() => {});
