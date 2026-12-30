import test from 'node:test';
import assert from 'node:assert/strict';
import rrule from 'rrule';

globalThis.rrule = rrule;
const { dailyBrief, endOfDay, forgottenTasks, freeTime, meetingContext, meetingGap, turnOffHelp, workHours } = await import('../src/proactive.js');

const MIN = 60_000;
const at = (h, m = 0, day = 30) => new Date(2026, 11, day, h, m);
const notes = [
  { title: 'Planejamento', date: '2026-12-30', open: [{ text: 'hoje', owner: '' }] },
  { title: 'planejamento ', date: '2026-12-22', open: [
    { text: 'roteiro', owner: 'Carlos' }, { text: 'tabela', owner: 'Ana' }, { text: 'avisar', owner: '' },
  ] },
  { title: 'Planejamento', date: '2026-12-15', open: [{ text: 'velho', owner: 'Ana' }] },
  { title: 'Daily', date: '2026-12-29', open: [] },
];
const alert = (title) => ({ title, start: at(10) });
const light = { help: 'light' };
const on = { help: 'on', myName: 'ana' };
const meeting = (h, mins, title = 'M') => ({ uid: title + h, start: at(h), duration: mins * MIN, exdates: [] });

test('before a meeting, shows what is open from the last one with that title', () => {
  assert.equal(meetingContext(alert('Planejamento'), notes, light, {}), 'Still open from Dec 22: Carlos: roteiro; Ana: tabela (+1)');
});

test('nothing to say without a past note, without open tasks, or with help off', () => {
  assert.equal(meetingContext(alert('Retro'), notes, light, {}), null);
  assert.equal(meetingContext(alert('Daily'), notes, light, {}), null);
  assert.equal(meetingContext(alert('Planejamento'), notes, { help: 'off' }, {}), null);
});

test('"don\'t show this again" turns off only that kind of help', () => {
  const state = {};
  turnOffHelp('context', state);
  assert.equal(meetingContext(alert('Planejamento'), notes, on, state), null);
  assert.ok(dailyBrief([], notes, on, state, at(9).getTime()));
});

test('free time skips meetings and needs at least an hour', () => {
  const events = [meeting(9, 60), meeting(10, 30), meeting(11, 30), meeting(13, 120)];
  const [from, to] = freeTime(events, at(8, 30).getTime());
  assert.deepEqual([from.getHours(), from.getMinutes(), to.getHours()], [11, 30, 13]);
  assert.equal(freeTime([meeting(16, 90)], at(16).getTime()), null);
});

test('the summary of the day comes once a day, from the start of work, only at the "on" level', () => {
  const events = [meeting(10, 60), meeting(14, 30)];
  const state = {};
  assert.equal(dailyBrief(events, notes, on, state, at(7, 30).getTime()), null);
  assert.deepEqual(dailyBrief(events, notes, on, state, at(9).getTime()), [
    'Today: 2 more meetings.',
    'Free from 09:00 to 10:00.',
    '2 open tasks with your name in meeting notes.',
  ]);
  assert.equal(dailyBrief(events, notes, on, state, at(11).getTime()), null);
  assert.ok(dailyBrief(events, notes, on, state, at(9, 0, 31).getTime()));
  assert.equal(dailyBrief(events, notes, light, {}, at(9).getTime()), null);
});

test('without a name, the summary leaves tasks out', () => {
  assert.equal(dailyBrief([], notes, { help: 'on' }, {}, at(9).getTime()).length, 2);
});

test('working hours come from the settings, with a fallback for nonsense', () => {
  assert.deepEqual(workHours({}), [8, 18]);
  assert.deepEqual(workHours({ workStart: 10, workEnd: 19 }), [10, 19]);
  assert.deepEqual(workHours({ workStart: 19, workEnd: 10 }), [8, 18]);
  assert.equal(dailyBrief([], notes, { ...on, workStart: 10, workEnd: 19 }, {}, at(9, 30).getTime()), null);
  assert.ok(dailyBrief([], notes, { ...on, workStart: 10, workEnd: 19 }, {}, at(10).getTime()));
});

test('a task with your name open for a week is brought up once a day', () => {
  const state = {};
  const old = [
    { title: 'Planejamento', date: '2026-12-15', open: [{ text: 'velho', owner: 'Ana' }] },
    { title: 'Retro', date: '2026-12-01', open: [{ text: 'mais velho', owner: 'ana' }] },
    { title: 'Daily', date: '2026-12-28', open: [{ text: 'novo', owner: 'Ana' }] },
  ];
  assert.deepEqual(forgottenTasks(old, on, state, at(10).getTime()), [
    'Open for 29 days: mais velho (Retro, Dec 1).',
    'And 1 more old task with your name.',
  ]);
  assert.equal(forgottenTasks(old, on, state, at(15).getTime()), null);
  assert.equal(forgottenTasks(old, { help: 'on' }, {}, at(10).getTime()), null, 'needs your name');
  assert.equal(forgottenTasks([old[2]], on, {}, at(10).getTime()), null, 'nothing a week old');
});

test('the end of the day comes in the last hour, once, when something happened', () => {
  const today = [{ title: 'Planejamento', date: '2026-12-30', decisions: 2, tasks: 3, open: [{ text: 'x', owner: 'Ana' }] }];
  const events = [meeting(10, 60), meeting(14, 30)];
  const state = {};
  assert.equal(endOfDay(events, today, on, state, at(16, 30).getTime()), null);
  assert.deepEqual(endOfDay(events, today, on, state, at(17, 15).getTime()), [
    'Today: 2 meetings, 1 note.',
    "2 decisions and 3 tasks in today's notes.",
    '1 of them with your name, still open.',
  ]);
  assert.equal(endOfDay(events, today, on, state, at(17, 30).getTime()), null);
  assert.equal(endOfDay([], [], on, {}, at(17, 15).getTime()), null, 'a quiet day says nothing');
});

test('a short gap between meetings gets a break, once', () => {
  const events = [{ ...meeting(10, 50), summary: 'A' }, { ...meeting(11, 30), summary: 'Retro' }];
  const session = {};
  assert.equal(meetingGap(events, on, {}, session, at(10, 49).getTime()), null);
  assert.equal(meetingGap(events, on, {}, session, at(10, 50).getTime()), '10 mins until Retro. Stretch, get some water?');
  assert.equal(meetingGap(events, on, {}, session, at(10, 51).getTime()), null);
  const backToBack = [meeting(10, 60), meeting(11, 30)];
  assert.equal(meetingGap(backToBack, on, {}, {}, at(11).getTime()), null, 'no gap: the meeting alert is enough');
  assert.equal(meetingGap(events, light, {}, {}, at(10, 50).getTime()), null);
});
