import test from 'node:test';
import assert from 'node:assert/strict';
import { checkBreak, freshSession, meetingAlerts, snooze } from '../src/reminders.js';

const settings = { maxHours: 1, breakMinutes: 10, remindMinutes: 5 };
const NOW = 1_800_000_000_000;
const MIN = 60_000;
const pet = (activeSeconds = 0) => ({ hatched: true, activeSeconds, snoozeUntil: 0 });
const active = { now: NOW, idle: 0, elapsed: 15, reminding: false };
const away = { ...active, idle: 600 };

test('reminds only after the limit', () => {
  const state = pet(3570);
  assert.equal(checkBreak(state, freshSession(), settings, active).remind, false);
  assert.equal(checkBreak(state, freshSession(), settings, active).remind, true);
});

test('an egg never reminds', () => {
  assert.equal(checkBreak({ ...pet(9999), hatched: false }, freshSession(), settings, active).remind, false);
});

test('snooze waits 15 minutes', () => {
  const state = pet(3600);
  const session = freshSession();
  assert.equal(snooze(state, session, settings, NOW), true);
  assert.equal(checkBreak(state, session, settings, { ...active, now: NOW + 14 * MIN }).remind, false);
  assert.equal(checkBreak(state, session, settings, { ...active, now: NOW + 15 * MIN }).remind, true);
});

test('a break resets the counter and welcomes back only on return', () => {
  const state = pet(3600);
  const session = freshSession();
  const gone = checkBreak(state, session, settings, { ...away, reminding: true });
  assert.deepEqual([gone.away, gone.welcomeBack, gone.remind, state.activeSeconds], [true, false, false, 0]);
  assert.equal(checkBreak(state, session, settings, away).welcomeBack, false);
  assert.equal(checkBreak(state, session, settings, active).welcomeBack, true);
  assert.equal(checkBreak(state, session, settings, active).welcomeBack, false);
});

test('time away below the limit is not greeted', () => {
  const state = pet(60);
  const session = freshSession();
  checkBreak(state, session, settings, away);
  assert.equal(checkBreak(state, session, settings, active).welcomeBack, false);
});

test('the test button leaves the real counter alone', () => {
  const state = pet(60);
  const session = { ...freshSession(), testing: true };
  const result = checkBreak(state, session, settings, active);
  assert.deepEqual([result.remind, result.seconds, state.activeSeconds], [true, 3600, 75]);
  assert.equal(snooze(state, session, settings, NOW), false);
  assert.equal(state.snoozeUntil, 0);
  assert.equal(checkBreak(state, session, settings, active).remind, false);
});

test('meetings at the same time come together, once before and once at the start', () => {
  const start = new Date(NOW + 5 * MIN);
  const events = [{ uid: 'a', start, summary: 'Alpha' }, { uid: 'b', start }];
  const session = freshSession();
  assert.deepEqual(meetingAlerts(events, session, settings, NOW - MIN), []);
  assert.deepEqual(meetingAlerts(events, session, settings, NOW), ['Meeting in 5 min: Alpha', 'Meeting in 5 min: Untitled meeting']);
  assert.deepEqual(meetingAlerts(events, session, settings, NOW + MIN), []);
  assert.deepEqual(meetingAlerts(events, session, settings, NOW + 5 * MIN), ['Meeting starting now: Alpha', 'Meeting starting now: Untitled meeting']);
  assert.deepEqual(meetingAlerts(events, session, settings, NOW + 5.5 * MIN), []);
});
