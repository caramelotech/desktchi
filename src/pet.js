import { parseIcs, upcoming } from './ics.js';
import { LANGUAGES, resolveLang, t } from './i18n.js';
import { HELP_LEVELS, WORK_DEFAULTS, dailyBrief, endOfDay, forgottenTasks, meetingContext, meetingGap, turnOffHelp } from './proactive.js';
import { answerNotes, checkBreak, freshSession, meetingAlerts, notesAnswers, notesOffer, snooze } from './reminders.js';

const T = window.__TAURI__;
const TICK_MS = 15_000;
const CALENDAR_REFRESH_MS = 5 * 60_000;
const NUMBERS = { maxHours: 5, breakMinutes: 10, hatchMinutes: 2, remindMinutes: 5 };
const MODELS = ['base', 'small', 'medium'];
const SUMMARIES = ['off', 'ollama', 'claude'];
const OPEN_WITH = ['obsidian', 'vscode', 'default'];
const DEFAULTS = { ...NUMBERS, notes: false, notesModel: 'small', keepAudio: false, summary: 'off', ollamaModel: 'llama3.1:8b', openWith: 'obsidian', embedModel: '', help: 'light', myName: '', ...WORK_DEFAULTS, pet: 'desktchi', language: 'auto' };
const PETS = ['desktchi', 'caramelo'];
const freshState = () => ({ createdAt: Date.now(), hatched: false, activeSeconds: 0, snoozeUntil: 0 });

const pet = document.getElementById('pet');
const bubble = document.getElementById('bubble');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const load = (key, defaults) => {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return { ...defaults }; }
};

let settings = load('settings', DEFAULTS);
// The language actually used: "auto" follows the system. Kept in settings for the other modules.
const withLang = (s) => ({ ...s, lang: resolveLang(s.language, globalThis.navigator?.language) });
settings = withLang(settings);
const tr = (key, vars) => t(settings.lang, key, vars, settings.pet);
let state = load('state', freshState());
const session = freshSession();
const save = () => {
  localStorage.setItem('settings', JSON.stringify(settings));
  localStorage.setItem('state', JSON.stringify(state));
};

const fmt = (sec) => `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;

let bubbleTimer;
let alertUntil = 0; // while a meeting alert is up, other messages wait
let alertsShown = [];
function say(text, ms = 8000) {
  if (Date.now() < alertUntil) return;
  const lines = [text].flat();
  bubble.replaceChildren(...lines.map((line) => {
    // A line is a string, or { text, wrap } for one that may take more than one line in a list.
    const span = document.createElement('span');
    span.textContent = typeof line === 'string' ? line : line.text;
    if (line.wrap) span.className = 'wrap';
    return span;
  }));
  bubble.classList.toggle('list', lines.length > 1);
  bubble.hidden = false;
  clearTimeout(bubbleTimer);
  if (ms) bubbleTimer = setTimeout(() => { bubble.hidden = true; }, ms);
}

function alertMeetings(alerts, ms) {
  // Newest first. Alerts still on screen stay, except an older one about the same meeting.
  const still = Date.now() < alertUntil ? alertsShown.filter((a) => !alerts.some((b) => b.meeting === a.meeting)) : [];
  alertsShown = [...alerts, ...still];
  const lines = alertsShown.map((a) => (a.wrap ? a : a.text));
  alertUntil = 0;
  // The bubble fits 4 lines.
  say(lines.length > 4 ? [...lines.slice(0, 3), tr('more', { n: lines.length - 3 })] : lines, ms);
  alertUntil = Date.now() + ms;
  jump();
}

// A question in the bubble. Stays up like a meeting alert, until answered or `ms` passes.
function ask(text, choices, ms = 60_000) {
  alertUntil = 0;
  say(text, ms);
  const row = document.createElement('span');
  row.className = 'choices';
  for (const [label, action] of choices) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      alertUntil = 0;
      bubble.hidden = true;
      action();
    });
    row.append(b);
  }
  bubble.append(row);
  alertUntil = Date.now() + ms;
}

// ---- Meeting notes (RFC 001, phase 1) ----
let recording = false;

function showRecording(on) {
  recording = on;
  pet.classList.toggle('recording', on);
}

const LABELS = { yes: 'notes.yes', no: 'notes.no', always: 'notes.always' };

function askNotes(alert, context) {
  ask(
    [tr('notes.ask', { title: alert.title }), ...(context ? [{ text: context, wrap: true }] : []), tr('notes.warn')],
    notesAnswers(alert).map((answer) => [tr(LABELS[answer]), () => {
      const record = answerNotes(alert, answer, state);
      save();
      if (record) startNotes(alert);
    }]),
  );
}

const pad = (n) => String(n).padStart(2, '0');

async function startNotes(alert, always = false) {
  const d = alert.start;
  const meeting = {
    title: alert.title,
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    start: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    attendees: alert.attendees ?? [],
  };
  try {
    await T.core.invoke('start_recording', { meeting, model: settings.notesModel, keepAudio: settings.keepAudio });
  } catch (err) {
    say(tr('notes.cant', { error: err }), 10_000);
    return;
  }
  showRecording(true);
  jump();
  alertUntil = 0;
  say(always ? tr('notes.startedAlways', { title: alert.title }) : tr('notes.started'), 8000);
}

// The notes window, on this note: summary, transcript and Improve.
const showNotes = (file) => T.core.invoke('show_notes', { file }).catch((err) => say(String(err), 8000));

// Opens the note where the person chose. Obsidian needs the notes folder inside a vault.
async function openNote() {
  try {
    const used = await T.core.invoke('open_last_note', { with: settings.openWith });
    if (settings.openWith === 'obsidian' && used !== 'obsidian') say(tr('notes.notInVault'), 10_000);
  } catch (err) {
    say(String(err), 8000);
  }
}

async function stopNotes() {
  let file;
  showRecording(false);
  say(tr('notes.finishing'), 0);
  try {
    file = await T.core.invoke('stop_recording');
  } catch (err) {
    bubble.hidden = true;
    say(String(err), 10_000);
    return;
  }
  bubble.hidden = true;
  digest.at = 0; // a new note: read the notes again next time
  if (settings.summary !== 'off') {
    say(tr('notes.summarizing'), 0);
    try {
      await T.core.invoke('summarize_last_note', { provider: settings.summary, ollamaModel: settings.ollamaModel });
    } catch (err) {
      bubble.hidden = true;
      ask(tr('notes.noSummary', { error: err }), [
        [tr('notes.view'), () => showNotes(file)],
        [tr('notes.open'), openNote],
      ], 30_000);
      return;
    }
    bubble.hidden = true;
  }
  ask(tr('notes.saved'), [
    [tr('notes.view'), () => showNotes(file)],
    [tr('notes.open'), openNote],
  ], 30_000);
}

// Which pet to draw (Settings → Pet) and its name for screen readers.
function showPet() {
  pet.dataset.pet = settings.pet;
  pet.setAttribute('aria-label', tr('pet.label'));
}

function setMode(mode) {
  pet.classList.remove('egg', 'hatching', 'stretching', 'idle', 'walking');
  pet.classList.add(mode);
}

function jump() {
  pet.classList.remove('jump');
  void pet.offsetWidth; // restart the animation
  pet.classList.add('jump');
}

// ---- Walking around the screen ----
let walking = false;
let walks = 0;

async function screenArea() {
  const mon = await T.window.currentMonitor();
  return { area: mon.workArea ?? { position: mon.position, size: mon.size }, scale: mon.scaleFactor };
}

async function walk() {
  if (walking) return;
  walking = true;
  const id = ++walks;
  const going = () => walking && id === walks; // a new walk ends this one
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; // remind without moving
  setMode('walking');
  const win = T.window.getCurrentWindow();
  const { area, scale } = await screenArea();
  const size = await win.outerSize();
  let { x, y } = await win.outerPosition();
  const speed = 3 * scale;
  while (going()) {
    const tx = area.position.x + Math.random() * (area.size.width - size.width);
    const ty = area.position.y + Math.random() * (area.size.height - size.height);
    pet.classList.toggle('flip', tx < x);
    while (going() && Math.hypot(tx - x, ty - y) > speed) {
      const d = Math.hypot(tx - x, ty - y);
      x += ((tx - x) / d) * speed;
      y += ((ty - y) / d) * speed;
      await win.setPosition(new T.dpi.PhysicalPosition(Math.round(x), Math.round(y)));
      await sleep(30);
    }
    await sleep(1000);
  }
  if (id !== walks) return;
  pet.classList.remove('flip');
  setMode(state.hatched ? 'idle' : 'egg');
}

// ---- Calendar ----
let events = [];
let calendarError = '';
let calendarLinked = false;

async function refreshCalendar() {
  try {
    const text = await T.core.invoke('fetch_ics');
    calendarLinked = text !== null;
    events = calendarLinked ? parseIcs(text) : [];
    calendarError = '';
  } catch (e) {
    calendarLinked = true;
    calendarError = String(e);
  }
}

// Older versions kept the calendar link in localStorage: move it to the OS credential store.
async function migrateCalendarLink() {
  if (!settings.icsUrl) return;
  try {
    await T.core.invoke('set_ics_url', { url: settings.icsUrl });
  } catch {
    // Invalid old link: drop it, the user can paste it again.
  }
  delete settings.icsUrl;
  save();
}

// ---- Help during the day (proactive.js) ----
let digest = { at: 0, notes: [] };

// Titles, dates and open tasks of the notes, read again at most every 5 minutes.
async function recentNotes() {
  if (Date.now() - digest.at < 5 * 60_000) return digest.notes;
  let notes = [];
  try {
    notes = (await T.core.invoke('notes_digest')) ?? [];
  } catch {
    // No notes folder yet: nothing to say.
  }
  digest = { at: Date.now(), notes };
  return notes;
}

const HELP_EVERY_MS = 60 * 60_000; // summaries and reminders: at most one per hour

function showHelp(kind, lines) {
  save();
  ask(lines, [
    [tr('ok'), () => {}],
    [tr('help.off'), () => { turnOffHelp(kind, state); save(); }],
  ], 60_000);
}

async function maybeHelp(idle) {
  if (settings.help !== 'on' || recording || walking || idle > 60 || !state.hatched || Date.now() < alertUntil) return;
  const now = Date.now();
  // Between two meetings the moment is short, so it doesn't wait for the hourly limit.
  const gap = calendarError ? null : meetingGap(events, settings, state, session, now);
  if (gap) return showHelp('gap', [gap]);
  if (now - (state.lastHelpAt ?? 0) < HELP_EVERY_MS) return;
  const notes = await recentNotes();
  const help = (!calendarError && [['brief', dailyBrief(events, notes, settings, state, now)], ['endofday', endOfDay(events, notes, settings, state, now)]].find(([, l]) => l))
    || [['forgotten', forgottenTasks(notes, settings, state, now)]].find(([, l]) => l);
  if (!help) return;
  state.lastHelpAt = now;
  showHelp(...help);
}

async function checkMeetings() {
  const alerts = meetingAlerts(events, session, settings, Date.now());
  if (!alerts.length) return;
  const notes = settings.help === 'off' ? [] : await recentNotes();
  const context = alerts.map((a) => meetingContext(a, notes, settings, state)).find(Boolean);
  alertMeetings(context ? [...alerts, { meeting: 'context', text: context, wrap: true }] : alerts, 60_000);
  for (const alert of alerts) {
    const offer = notesOffer(alert, settings, state, session, { recording });
    if (offer === 'record') return startNotes(alert, true);
    if (offer === 'ask') return askNotes(alert, context);
  }
}

// ---- Main loop ----
let hatchingNow = false;
let lastTick = Date.now();

async function hatch() {
  hatchingNow = true;
  setMode('hatching');
  say(tr('hatch.start'), 3000);
  await sleep(2500);
  state.hatched = true;
  save();
  // The Caramelo leaves the bed and stretches with a yawn before sitting down.
  if (settings.pet === 'caramelo') {
    setMode('stretching');
    await sleep(3200);
  }
  hatchingNow = false;
  setMode('idle');
  jump();
  say(tr('hatch.hello'), 10_000);
}

async function tick() {
  const now = Date.now();
  const elapsed = Math.min((now - lastTick) / 1000, (TICK_MS / 1000) * 2); // cap after sleep/wake
  lastTick = now;

  const idle = await T.core.invoke('idle_seconds');
  const check = checkBreak(state, session, settings, { now, idle, elapsed, reminding: walking });
  if (check.welcomeBack) say(tr('break.welcome'), 8000);

  if (!state.hatched && !hatchingNow && !session.testing && now >= state.createdAt + settings.hatchMinutes * 60_000) hatch();

  if (check.remind) {
    if (!walking) walk();
    say(tr('break.ask', { time: fmt(check.seconds) }), 0);
  } else if (walking) {
    walking = false;
    if (now >= alertUntil) bubble.hidden = true;
  }

  await checkMeetings();
  await maybeHelp(idle);
  save();
}

function status() {
  const now = Date.now();
  const next = upcoming(events, new Date(now), new Date(now + 7 * 86_400_000))[0];
  return {
    active: fmt(state.activeSeconds),
    hatched: state.hatched,
    egg: state.hatched ? tr('status.hatched') : tr('status.hatchesIn', { mins: Math.max(0, Math.ceil((state.createdAt + settings.hatchMinutes * 60_000 - now) / 60_000)) }),
    nextMeeting: next
      ? `${next.start.toLocaleString(settings.lang === 'pt' ? 'pt-BR' : 'en', { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${next.summary || tr('status.untitled')}`
      : tr(calendarError ? 'status.unavailable' : calendarLinked ? 'status.noMeetings' : 'status.noCalendar'),
    calendarError,
    calendarLinked,
  };
}

// ---- Pointer: click, drag, right-click ----
function setupPointer() {
  const win = T.window.getCurrentWindow();
  let start = null;
  let dragged = false;

  pet.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    start = { x: e.screenX, y: e.screenY };
    dragged = false;
  });
  pet.addEventListener('mousemove', (e) => {
    if (!start || dragged || pet.classList.contains('walking') || !(e.buttons & 1)) return;
    if (Math.hypot(e.screenX - start.x, e.screenY - start.y) > 4) {
      dragged = true;
      win.startDragging();
    }
  });
  pet.addEventListener('mouseup', (e) => {
    if (e.button !== 0 || !start) return;
    start = null;
    if (!dragged) onClick();
  });
  pet.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    const settingsWin = await T.window.Window.getByLabel('settings');
    await settingsWin.show();
    await settingsWin.unminimize();
    await settingsWin.setFocus();
  });
  bubble.addEventListener('click', () => {
    if (walking && Date.now() >= alertUntil) return onClick();
    alertUntil = 0;
    bubble.hidden = true;
  });
}

function onClick() {
  alertUntil = 0;
  if (recording) {
    stopNotes();
  } else if (walking) {
    walking = false;
    const snoozed = snooze(state, session, settings, Date.now());
    save();
    say(tr(snoozed ? 'break.snoozed' : 'break.testOver'), 6000);
  } else if (!state.hatched) {
    say(tr('egg.click'), 4000);
  } else {
    jump();
    say(tr('active', { time: fmt(state.activeSeconds) }), 4000);
  }
}

// ---- Messages from the settings window ----
function setupEvents() {
  const reply = () => T.event.emit('settings-current', { settings, status: status() });
  T.event.listen('settings-request', reply);
  T.event.listen('settings-save', async ({ payload }) => {
    const next = { ...DEFAULTS };
    for (const k of Object.keys(NUMBERS)) next[k] = Number(payload[k]) > 0 ? Number(payload[k]) : NUMBERS[k];
    next.notes = payload.notes === true;
    next.notesModel = MODELS.includes(payload.notesModel) ? payload.notesModel : DEFAULTS.notesModel;
    next.keepAudio = payload.keepAudio === true;
    next.pet = PETS.includes(payload.pet) ? payload.pet : DEFAULTS.pet;
    next.language = LANGUAGES.includes(payload.language) ? payload.language : DEFAULTS.language;
    next.summary = SUMMARIES.includes(payload.summary) ? payload.summary : DEFAULTS.summary;
    next.openWith = OPEN_WITH.includes(payload.openWith) ? payload.openWith : DEFAULTS.openWith;
    next.embedModel = /^[\w.:/-]{0,100}$/.test(payload.embedModel ?? '') ? payload.embedModel ?? '' : DEFAULTS.embedModel;
    next.ollamaModel = /^[\w.:/-]{1,100}$/.test(payload.ollamaModel ?? '') ? payload.ollamaModel : DEFAULTS.ollamaModel;
    next.help = HELP_LEVELS.includes(payload.help) ? payload.help : DEFAULTS.help;
    next.myName = String(payload.myName ?? '').trim().slice(0, 80);
    const hour = (v) => (Number.isInteger(Number(v)) && v !== '' ? Number(v) : NaN);
    const [ws, we] = [hour(payload.workStart), hour(payload.workEnd)];
    Object.assign(next, ws >= 0 && we <= 24 && ws < we ? { workStart: ws, workEnd: we } : WORK_DEFAULTS);
    settings = withLang(next);
    showPet();
    save();
    await refreshCalendar();
    reply();
    tick();
  });
  T.event.listen('pet-command', ({ payload }) => {
    if (payload === 'test-break') {
      session.testing = true;
      tick();
    } else if (payload === 'test-meeting') {
      alertMeetings([{ meeting: 'test', text: tr('meeting.soon', { mins: 5, title: tr('meeting.test') }) }], 15_000);
    } else if (payload === 'hatch-now') {
      state.createdAt = 0;
      tick();
    } else if (payload === 'record-now') {
      // A note with no meeting: from the button in the settings.
      if (!recording) startNotes({ title: tr('notes.quickTitle'), start: new Date(), attendees: [] });
    } else if (payload === 'stop-recording') {
      if (recording) stopNotes();
    } else if (payload === 'refresh-calendar') {
      refreshCalendar().then(reply);
    } else if (payload === 'reset-egg') {
      walking = session.testing = false;
      alertUntil = 0;
      // A new pet, but the person's choices stay: "always take notes" and "don't show this again".
      state = { ...freshState(), notesAlways: state.notesAlways, helpOff: state.helpOff, briefDay: state.briefDay };
      save();
      setMode('egg');
      say(tr('egg.new'), 4000);
    }
    reply();
  });
}

async function start() {
  const win = T.window.getCurrentWindow();
  const { area } = await screenArea();
  const size = await win.outerSize();
  await win.setPosition(new T.dpi.PhysicalPosition(
    Math.round(area.position.x + area.size.width - size.width - 40),
    Math.round(area.position.y + area.size.height - size.height),
  ));
  showPet();
  setMode(state.hatched ? 'idle' : 'egg');
  if (!state.hatched) say(tr('egg.first'), 8000);
  save();
  setupPointer();
  setupEvents();
  // The settings window is never closed, but the pet's page can reload: ask Rust.
  showRecording(Boolean((await T.core.invoke('recording_status'))?.recording));
  T.event.listen('recording-changed', ({ payload }) => showRecording(payload === true));
  T.event.listen('recording-silent', () => {
    alertUntil = 0;
    say(tr('notes.silent'), 20_000);
  });
  await migrateCalendarLink();
  await refreshCalendar();
  tick();
  setInterval(tick, TICK_MS);
  setInterval(refreshCalendar, CALENDAR_REFRESH_MS);
}

// Opened in a plain browser (no Tauri): preview a mode with ?mode=egg|hatching|idle|walking&say=text&pet=caramelo
function preview() {
  const q = new URLSearchParams(location.search);
  if (PETS.includes(q.get('pet'))) settings.pet = q.get('pet');
  showPet();
  setMode(q.get('mode') || 'idle');
  if (q.get('say')) say(q.get('say'), 0);
}

if (T) start(); else preview();
