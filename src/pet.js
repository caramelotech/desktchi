import { parseIcs, upcoming } from './ics.js';

const T = window.__TAURI__;
const TICK_MS = 15_000;
const CALENDAR_REFRESH_MS = 5 * 60_000;
const SNOOZE_MS = 15 * 60_000;
const DEFAULTS = { maxHours: 5, breakMinutes: 10, hatchMinutes: 2, remindMinutes: 5 };
const freshState = () => ({ createdAt: Date.now(), hatched: false, activeSeconds: 0, snoozeUntil: 0 });

const pet = document.getElementById('pet');
const bubble = document.getElementById('bubble');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const load = (key, defaults) => {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return { ...defaults }; }
};

let settings = load('settings', DEFAULTS);
let state = load('state', freshState());
const save = () => {
  localStorage.setItem('settings', JSON.stringify(settings));
  localStorage.setItem('state', JSON.stringify(state));
};

const fmt = (sec) => `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;

let bubbleTimer;
function say(text, ms = 8000) {
  bubble.textContent = text;
  bubble.hidden = false;
  clearTimeout(bubbleTimer);
  if (ms) bubbleTimer = setTimeout(() => { bubble.hidden = true; }, ms);
}

function setMode(mode) {
  pet.classList.remove('egg', 'hatching', 'idle', 'walking');
  pet.classList.add(mode);
}

function jump() {
  pet.classList.remove('jump');
  void pet.offsetWidth; // restart the animation
  pet.classList.add('jump');
}

// ---- Walking around the screen ----
let walking = false;

async function screenArea() {
  const mon = await T.window.currentMonitor();
  return { area: mon.workArea ?? { position: mon.position, size: mon.size }, scale: mon.scaleFactor };
}

async function walk() {
  if (walking) return;
  walking = true;
  setMode('walking');
  const win = T.window.getCurrentWindow();
  const { area, scale } = await screenArea();
  const size = await win.outerSize();
  let { x, y } = await win.outerPosition();
  const speed = 3 * scale;
  while (walking) {
    const tx = area.position.x + Math.random() * (area.size.width - size.width);
    const ty = area.position.y + Math.random() * (area.size.height - size.height);
    pet.classList.toggle('flip', tx < x);
    while (walking && Math.hypot(tx - x, ty - y) > speed) {
      const d = Math.hypot(tx - x, ty - y);
      x += ((tx - x) / d) * speed;
      y += ((ty - y) / d) * speed;
      await win.setPosition(new T.dpi.PhysicalPosition(Math.round(x), Math.round(y)));
      await sleep(30);
    }
    await sleep(1000);
  }
  pet.classList.remove('flip');
  setMode(state.hatched ? 'idle' : 'egg');
}

// ---- Calendar ----
let events = [];
let calendarError = '';
let calendarLinked = false;
const notified = new Set();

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

function checkMeetings() {
  const now = Date.now();
  const soon = upcoming(events, new Date(now - 60_000), new Date(now + settings.remindMinutes * 60_000));
  for (const e of soon) {
    const key = `${e.uid}|${e.start.getTime()}`;
    const mins = Math.round((e.start - now) / 60_000);
    const title = e.summary || 'Untitled meeting';
    if (mins > 0 && !notified.has(`${key}|pre`)) {
      notified.add(`${key}|pre`);
      say(`Meeting in ${mins} min: ${title}`, 60_000);
      jump();
    } else if (mins <= 0 && !notified.has(`${key}|now`)) {
      notified.add(`${key}|pre`).add(`${key}|now`);
      say(`Meeting starting now: ${title}`, 60_000);
      jump();
    }
  }
}

// ---- Main loop ----
let hatchingNow = false;
let lastTick = Date.now();

async function hatch() {
  hatchingNow = true;
  setMode('hatching');
  say('Something is happening…', 3000);
  await sleep(2500);
  state.hatched = true;
  save();
  hatchingNow = false;
  setMode('idle');
  jump();
  say("Hi! I'll stay right here. Right-click me for settings.", 10_000);
}

async function tick() {
  const now = Date.now();
  const elapsed = Math.min((now - lastTick) / 1000, (TICK_MS / 1000) * 2); // cap after sleep/wake
  lastTick = now;

  const idle = await T.core.invoke('idle_seconds');
  if (idle >= settings.breakMinutes * 60) {
    if (walking) say('Welcome back! Good break.', 8000);
    state.activeSeconds = 0;
    state.snoozeUntil = 0;
  } else {
    state.activeSeconds += elapsed;
  }

  if (!state.hatched && !hatchingNow && now >= state.createdAt + settings.hatchMinutes * 60_000) hatch();

  const overLimit = state.activeSeconds >= settings.maxHours * 3600 && now >= state.snoozeUntil;
  if (state.hatched && overLimit) {
    if (!walking) walk();
    say(`You've been on the computer for ${fmt(state.activeSeconds)}. Time for a break?`, 0);
  } else if (walking) {
    walking = false;
  }

  checkMeetings();
  save();
}

function status() {
  const now = Date.now();
  const next = upcoming(events, new Date(now), new Date(now + 7 * 86_400_000))[0];
  return {
    active: fmt(state.activeSeconds),
    egg: state.hatched ? 'Hatched' : `Hatches in ${Math.max(0, Math.ceil((state.createdAt + settings.hatchMinutes * 60_000 - now) / 60_000))} min`,
    nextMeeting: next ? `${next.start.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${next.summary || 'Untitled'}` : 'None found',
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
    if (!start || dragged || walking || !(e.buttons & 1)) return;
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
  bubble.addEventListener('click', () => { if (!walking) bubble.hidden = true; });
}

function onClick() {
  if (walking) {
    walking = false;
    state.snoozeUntil = Date.now() + SNOOZE_MS;
    save();
    say("Okay! I'll ask again in 15 minutes.", 6000);
  } else if (!state.hatched) {
    say('It feels warm in here…', 4000);
  } else {
    jump();
    say(`Active time: ${fmt(state.activeSeconds)}`, 4000);
  }
}

// ---- Messages from the settings window ----
function setupEvents() {
  const reply = () => T.event.emit('settings-current', { settings, status: status() });
  T.event.listen('settings-request', reply);
  T.event.listen('settings-save', async ({ payload }) => {
    const next = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) next[k] = Number(payload[k]) > 0 ? Number(payload[k]) : DEFAULTS[k];
    settings = next;
    save();
    await refreshCalendar();
    reply();
    tick();
  });
  T.event.listen('pet-command', ({ payload }) => {
    if (payload === 'test-break') {
      state.hatched = true;
      state.activeSeconds = settings.maxHours * 3600;
      state.snoozeUntil = 0;
      setMode(walking ? 'walking' : 'idle');
      tick();
    } else if (payload === 'test-meeting') {
      say('Meeting in 5 min: Test meeting', 15_000);
      jump();
    } else if (payload === 'hatch-now') {
      state.createdAt = 0;
      tick();
    } else if (payload === 'reset-egg') {
      walking = false;
      state = freshState();
      save();
      setMode('egg');
      say('A new egg!', 4000);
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
  setMode(state.hatched ? 'idle' : 'egg');
  if (!state.hatched) say('Right-click me for settings.', 8000);
  save();
  setupPointer();
  setupEvents();
  await migrateCalendarLink();
  await refreshCalendar();
  tick();
  setInterval(tick, TICK_MS);
  setInterval(refreshCalendar, CALENDAR_REFRESH_MS);
}

// Opened in a plain browser (no Tauri): preview a mode with ?mode=egg|hatching|idle|walking&say=text
function preview() {
  const q = new URLSearchParams(location.search);
  setMode(q.get('mode') || 'idle');
  if (q.get('say')) say(q.get('say'), 0);
}

if (T) start(); else preview();
