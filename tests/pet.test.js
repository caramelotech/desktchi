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
    dataset: {},
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, on) => (on ? classes.add(n) : classes.delete(n)),
    },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    addEventListener(name, handler) { this.handlers[name] = handler; },
  };
}

async function openPet(t, settings, { notes = [] } = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START });
  t.after(() => mock.timers.reset());
  const pet = element();
  const bubble = element();
  const listeners = {};
  const app = { moves: 0, calendar: null, calls: [], notes };
  const store = {
    settings: JSON.stringify({ maxHours: 5, breakMinutes: 10, hatchMinutes: 1, remindMinutes: 5, language: 'en', ...settings }),
    state: JSON.stringify({ createdAt: 0, hatched: true, activeSeconds: 0, snoozeUntil: 0 }),
  };
  const win = {
    outerSize: async () => ({ width: 220, height: 200 }),
    outerPosition: async () => ({ x: 0, y: 0 }),
    setPosition: async () => { app.moves++; },
  };
  const globals = {
    rrule,
    document: { getElementById: (id) => (id === 'pet' ? pet : bubble), createElement: () => element() },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    matchMedia: () => ({ matches: false }),
    window: {
      __TAURI__: {
        core: {
          invoke: async (name, args) => {
            app.calls.push(name === 'idle_seconds' ? name : [name, args]);
            return ({ idle_seconds: 0, fetch_ics: app.calendar, stop_recording: '2027-01-15-alpha.md', notes_digest: app.notes })[name];
          },
        },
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
    store,
    lines: () => (bubble.hidden ? [] : bubble.children.filter((c) => c.textContent !== undefined).map((c) => c.textContent)),
    choices: () => (bubble.hidden ? [] : bubble.children.flatMap((c) => c.children).map((b) => b.textContent)),
    choose: async (label) => {
      const b = bubble.children.flatMap((c) => c.children).find((x) => x.textContent === label);
      b.handlers.click({ stopPropagation() {} });
      await flush();
    },
    recording: () => pet.classList.contains('recording'),
    petKind: () => pet.dataset.pet,
    mode: () => ['egg', 'hatching', 'stretching', 'idle', 'walking'].find((m) => pet.classList.contains(m)),
    petLabel: () => pet.attributes['aria-label'],
    invoked: (name) => app.calls.filter((c) => c[0] === name).map((c) => c[1]),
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

test('asks before a meeting, records on yes and stops on click', async (t) => {
  const pet = await openPet(t, { notes: true, notesModel: 'small', keepAudio: false });
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  assert.deepEqual(pet.lines(), ['Take notes of “Alpha”?', 'Let everyone know you are recording.']);
  assert.deepEqual(pet.choices(), ['Yes', 'No']);
  await pet.choose('Yes');
  const [start] = pet.invoked('start_recording');
  assert.equal(start.model, 'small');
  assert.equal(start.keepAudio, false);
  assert.equal(start.meeting.title, 'Alpha');
  assert.match(start.meeting.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(start.meeting.start, /^\d{2}:\d{2}$/);
  assert.ok(pet.recording());
  pet.click();
  await flush();
  assert.equal(pet.invoked('stop_recording').length, 1);
  assert.ok(!pet.recording());
  assert.deepEqual(pet.choices(), ['See', 'Open']);
});

test('no notes question while notes are off', async (t) => {
  const pet = await openPet(t);
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  assert.deepEqual(pet.lines(), ['Meeting in 5 min: Alpha']);
  assert.deepEqual(pet.invoked('start_recording'), []);
});

test('"no" does not record', async (t) => {
  const pet = await openPet(t, { notes: true });
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  await pet.choose('No');
  assert.deepEqual(pet.invoked('start_recording'), []);
  assert.ok(!pet.recording());
});

test('warns when the microphone gives only silence', async (t) => {
  const pet = await openPet(t, { notes: true });
  await pet.send('recording-silent');
  assert.match(pet.lines()[0], /only silence/);
});

test('with a summary model, the note is summarized before offering to open it', async (t) => {
  const pet = await openPet(t, { notes: true, summary: 'ollama', ollamaModel: 'llama3.1:8b' });
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  await pet.choose('Yes');
  pet.click();
  await flush();
  assert.deepEqual(pet.invoked('summarize_last_note'), [{ provider: 'ollama', ollamaModel: 'llama3.1:8b' }]);
  assert.deepEqual(pet.choices(), ['See', 'Open']);
});

test('without a summary model, nothing is sent anywhere', async (t) => {
  const pet = await openPet(t, { notes: true });
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  await pet.choose('Yes');
  pet.click();
  await flush();
  assert.deepEqual(pet.invoked('summarize_last_note'), []);
});

test('the meeting alert says what is still open from the last one', async (t) => {
  const pet = await openPet(t, { help: 'light' });
  pet.notes = [{ title: 'Alpha', date: '2027-01-08', open: [{ text: 'roteiro', owner: 'Carlos' }] }];
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  assert.deepEqual(pet.lines(), ['Meeting in 5 min: Alpha', 'Still open from Jan 8: Carlos: roteiro']);
});

test('with help off, the notes are not even read', async (t) => {
  const pet = await openPet(t, { help: 'off' });
  pet.notes = [{ title: 'Alpha', date: '2027-01-08', open: [{ text: 'roteiro', owner: 'Carlos' }] }];
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  assert.deepEqual(pet.lines(), ['Meeting in 5 min: Alpha']);
  assert.ok(!pet.calls.some((c) => c[0] === 'notes_digest'));
});

test('the summary of the day comes once, and can be turned off', async (t) => {
  const notes = [{ title: 'Alpha', date: '2027-01-08', open: [{ text: 'roteiro', owner: 'Carlos' }] }];
  const pet = await openPet(t, { help: 'on', myName: 'Carlos', maxHours: 1000 }, { notes });
  // START is 12:00 UTC: inside 7 am to 6 pm in the time zones the tests run in.
  assert.match(pet.lines().join(' '), /No more meetings today\. .* 1 open task with your name/);
  await pet.choose("Don't show this again");
  await pet.wait(24 * 3_600_000, 15 * 60_000);
  assert.ok(!pet.lines().some((l) => /meetings today/.test(l)));
});

test('a new egg keeps the choices about notes and help', async (t) => {
  const pet = await openPet(t, { help: 'on', maxHours: 1000 });
  await pet.choose("Don't show this again");
  await pet.send('pet-command', 'reset-egg');
  assert.ok(JSON.parse(pet.store.state).helpOff.includes('brief'));
});

test('a short gap between meetings brings a break, without waiting for the hourly limit', async (t) => {
  const pet = await openPet(t, { help: 'on', maxHours: 1000 });
  await pet.choose('OK'); // the summary of the day
  const time = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
  pet.calendar = [
    `BEGIN:VEVENT\nUID:a\nDTSTART:${time(START + 30 * MIN)}\nDURATION:PT30M\nSUMMARY:Alpha\nEND:VEVENT`,
    `BEGIN:VEVENT\nUID:b\nDTSTART:${time(START + 70 * MIN)}\nDURATION:PT30M\nSUMMARY:Beta\nEND:VEVENT`,
  ].join('\n');
  await pet.send('pet-command', 'refresh-calendar');
  await pet.wait(60 * MIN, 15_000);
  assert.match(pet.lines().join(' '), /until Beta\. Stretch/);
});

test('in Portuguese, the pet speaks Portuguese', async (t) => {
  const pet = await openPet(t, { language: 'pt', remindMinutes: 5 });
  await pet.meetings(['Alpha', START + 5 * MIN + 15_000]);
  await pet.wait(15_000);
  assert.deepEqual(pet.lines(), ['Reunião em 5 min: Alpha']);
});

test('the Caramelo is drawn and speaks as a dog', async (t) => {
  const pet = await openPet(t, { pet: 'caramelo', maxHours: 0.01 });
  assert.equal(pet.petKind(), 'caramelo');
  assert.match(pet.petLabel(), /Caramelo/);
  await pet.wait(MIN);
  assert.match(pet.lines()[0], /^Woof! .* Walk time\?/);
  await pet.send('settings-save', { maxHours: 0.01, breakMinutes: 10, hatchMinutes: 1, remindMinutes: 5, pet: 'desktchi', language: 'en' });
  assert.equal(pet.petKind(), 'desktchi');
});

test('the Caramelo stretches after waking up, then sits', async (t) => {
  const pet = await openPet(t, { pet: 'caramelo' });
  await pet.send('pet-command', 'reset-egg');
  assert.equal(pet.mode(), 'egg');
  await pet.send('pet-command', 'hatch-now');
  assert.equal(pet.mode(), 'hatching');
  await pet.wait(2500, 500);
  assert.equal(pet.mode(), 'stretching');
  await pet.wait(3500, 500);
  assert.equal(pet.mode(), 'idle');
});

test('the record button takes a quick note with no meeting, and the stop button ends it', async (t) => {
  const pet = await openPet(t, {});
  await pet.send('pet-command', 'record-now');
  const [start] = pet.invoked('start_recording');
  assert.equal(start.meeting.title, 'Quick note');
  assert.equal(start.meeting.start, `${String(new Date(START).getHours()).padStart(2, '0')}:00`);
  assert.deepEqual(start.meeting.attendees, []);
  assert.ok(pet.recording());

  await pet.send('pet-command', 'record-now'); // already recording: nothing new
  assert.equal(pet.invoked('start_recording').length, 1);

  await pet.send('pet-command', 'stop-recording');
  assert.equal(pet.invoked('stop_recording').length, 1);
  assert.ok(!pet.recording());

  await pet.send('pet-command', 'stop-recording'); // not recording: nothing to stop
  assert.equal(pet.invoked('stop_recording').length, 1);
});

test('opens the note where the person chose, and explains when Obsidian could not', async (t) => {
  const pet = await openPet(t, { openWith: 'obsidian' });
  await pet.send('pet-command', 'record-now');
  await pet.send('pet-command', 'stop-recording');
  await pet.choose('Open');
  assert.deepEqual(pet.invoked('open_last_note'), [{ with: 'obsidian' }]);
  // The fake Rust says nothing about which app opened it: as if the folder were not in a vault.
  assert.match(pet.lines()[0], /not inside an Obsidian vault/);
});
