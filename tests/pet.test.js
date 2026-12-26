// Runs the real pet.js with a fake window, clock and Tauri.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import rrule from 'rrule';

const MIN = 60_000;
const START = Date.UTC(2027, 0, 15, 12);
let copies = 0;

const flush = async () => { for (let i = 0; i < 3; i++) await new Promise(setImmediate); };

function element() {
  const classes = new Set();
  return {
    handlers: {},
    children: [],
    hidden: true,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, on) => (on ? classes.add(n) : classes.delete(n)),
    },
    replaceChildren(...children) { this.children = children; },
    addEventListener(name, handler) { this.handlers[name] = handler; },
  };
}

async function openPet(t, settings) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
  t.after(() => mock.timers.reset());
  const pet = element();
  const bubble = element();
  const listeners = {};
  const app = { moves: 0, calendar: null };
  const store = {
    settings: JSON.stringify({ maxHours: 5, breakMinutes: 10, hatchMinutes: 1, remindMinutes: 5, ...settings }),
    state: JSON.stringify({ createdAt: 0, hatched: true, activeSeconds: 0, snoozeUntil: 0 }),
  };
  const win = {
    outerSize: async () => ({ width: 220, height: 200 }),
    outerPosition: async () => ({ x: 0, y: 0 }),
    setPosition: async () => { app.moves++; },
  };
  const globals = {
    rrule,
    document: { getElementById: (id) => (id === 'pet' ? pet : bubble), createElement: () => ({}) },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    matchMedia: () => ({ matches: false }),
    window: {
      __TAURI__: {
        core: { invoke: async (name) => ({ idle_seconds: 0, fetch_ics: app.calendar })[name] },
        event: { listen: (name, handler) => { listeners[name] = handler; }, emit: () => {} },
        dpi: { PhysicalPosition: class {} },
        window: {
          getCurrentWindow: () => win,
          currentMonitor: async () => ({ position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 }, scaleFactor: 1 }),
        },
      },
    },
  };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  await import(`../src/pet.js?copy=${copies++}`);
  await flush();
  return Object.assign(app, {
    lines: () => (bubble.hidden ? [] : bubble.children.map((c) => c.textContent)),
    walking: () => pet.classList.contains('walking'),
    click: () => { pet.handlers.mousedown({ button: 0 }); pet.handlers.mouseup({ button: 0 }); },
    send: async (event, payload) => { listeners[event]({ payload }); await flush(); },
    wait: async (ms, step = 1000) => {
      for (let passed = 0; passed < ms; passed += step) { mock.timers.tick(step); await flush(); }
    },
    meetings: async (...list) => {
      const time = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
      app.calendar = list.map(([title, at]) => `BEGIN:VEVENT\nUID:${title}\nDTSTART:${time(at)}\nSUMMARY:${title}\nEND:VEVENT`).join('\n');
      await app.send('pet-command', 'refresh-calendar');
    },
  });
}

test('raising the limit takes the break request off the screen', async (t) => {
  const pet = await openPet(t, { maxHours: 0.01 });
  await pet.wait(MIN);
  assert.match(pet.lines()[0], /Time for a break/);
  await pet.send('settings-save', { maxHours: 8, breakMinutes: 10, hatchMinutes: 1, remindMinutes: 5 });
  assert.deepEqual(pet.lines(), []);
});

test('a break request waits for the meeting alert', async (t) => {
  const pet = await openPet(t, { maxHours: 0.01 });
  await pet.wait(MIN);
  await pet.meetings(['Alpha', START + 6 * MIN]);
  await pet.wait(15_000);
  assert.deepEqual(pet.lines(), ['Meeting in 5 min: Alpha']);
  await pet.wait(45_000);
  assert.deepEqual(pet.lines(), ['Meeting in 5 min: Alpha']);
  await pet.wait(30_000);
  assert.match(pet.lines()[0], /Time for a break/);
});

test('a new meeting alert joins the one on screen', async (t) => {
  const pet = await openPet(t, { remindMinutes: 30 });
  await pet.meetings(['Alpha', START + 10 * MIN], ['Beta', START + 40 * MIN]);
  await pet.wait(10 * MIN + 15_000);
  assert.deepEqual(pet.lines(), ['Meeting in 30 min: Beta', 'Meeting starting now: Alpha']);
});

test('the start of a meeting replaces its own warning', async (t) => {
  const pet = await openPet(t, { remindMinutes: 1 });
  await pet.meetings(['Alpha', START + 5 * MIN]);
  await pet.wait(4 * MIN + 15_000);
  assert.deepEqual(pet.lines(), ['Meeting in 1 min: Alpha']);
  await pet.wait(30_000);
  assert.deepEqual(pet.lines(), ['Meeting starting now: Alpha']);
});

test('a new walk ends the previous one', async (t) => {
  const pet = await openPet(t);
  await pet.send('pet-command', 'test-break');
  let before;
  do { before = pet.moves; await pet.wait(90, 30); } while (pet.moves > before); // resting between two targets
  pet.click();
  await pet.send('pet-command', 'test-break');
  await pet.wait(990, 30);
  const start = pet.moves;
  await pet.wait(300, 30);
  assert.ok(pet.moves - start <= 10, `${pet.moves - start} moves in 10 steps`);
  assert.ok(pet.walking());
});
