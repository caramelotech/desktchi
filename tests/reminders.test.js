import test from 'node:test';
import assert from 'node:assert/strict';
import rrule from 'rrule';
import { answerNotes, checkBreak, freshSession, meetingAlerts, notesAnswers, notesOffer, snooze, stopAlwaysNotes } from '../src/reminders.js';

globalThis.rrule = rrule; // meetingAlerts expands recurring events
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
  const lines = (now) => meetingAlerts(events, session, settings, now).map((a) => a.text);
  assert.deepEqual(lines(NOW - MIN), []);
  assert.deepEqual(lines(NOW), ['Meeting in 5 min: Alpha', 'Meeting in 5 min: Untitled meeting']);
  assert.deepEqual(lines(NOW + MIN), []);
  assert.deepEqual(lines(NOW + 5 * MIN), ['Meeting starting now: Alpha', 'Meeting starting now: Untitled meeting']);
  assert.deepEqual(lines(NOW + 5.5 * MIN), []);
});

const notesOn = { ...settings, notes: true };
const weekly = { meeting: 'w|1', uid: 'w', title: 'Weekly', recurring: true };
const oneOff = { meeting: 'o|1', uid: 'o', title: 'Kickoff', recurring: false };

test('alerts carry what the notes need', () => {
  const start = new Date(NOW + 5 * MIN);
  const [a] = meetingAlerts([{ uid: 'w', start, summary: 'Weekly', rrule: 'FREQ=WEEKLY', exdates: [], attendees: ['Ana'] }], freshSession(), settings, NOW);
  assert.deepEqual([a.uid, a.title, a.recurring, a.attendees, a.start], ['w', 'Weekly', true, ['Ana'], start]);
});

test('notes are never offered while they are off', () => {
  assert.equal(notesOffer(oneOff, settings, {}, freshSession()), null);
});

test('asks once per meeting, even with the alert before and at the start', () => {
  const session = freshSession();
  assert.equal(notesOffer(oneOff, notesOn, {}, session), 'ask');
  assert.equal(notesOffer(oneOff, notesOn, {}, session), null);
  assert.equal(notesOffer({ ...oneOff, meeting: 'o|2' }, notesOn, {}, session), 'ask');
});

test('does not ask while already recording', () => {
  assert.equal(notesOffer(oneOff, notesOn, {}, freshSession(), { recording: true }), null);
});

test('"always" is offered only for recurring meetings', () => {
  assert.deepEqual(notesAnswers(oneOff), ['yes', 'no']);
  assert.deepEqual(notesAnswers(weekly), ['yes', 'no', 'always']);
  const state = {};
  assert.equal(answerNotes(oneOff, 'always', state), false);
  assert.equal(state.notesAlways, undefined);
});

test('a recurring meeting set to "always" records on its own until the person stops it', () => {
  const state = {};
  assert.equal(answerNotes(weekly, 'always', state), true);
  assert.equal(answerNotes(weekly, 'always', state), true);
  assert.deepEqual(state.notesAlways, ['w']);
  assert.equal(notesOffer({ ...weekly, meeting: 'w|2' }, notesOn, state, freshSession()), 'record');
  stopAlwaysNotes('w', state);
  assert.equal(notesOffer({ ...weekly, meeting: 'w|3' }, notesOn, state, freshSession()), 'ask');
});

test('"yes" and "no" do not change the next meeting', () => {
  const state = {};
  assert.equal(answerNotes(weekly, 'yes', state), true);
  assert.equal(answerNotes(weekly, 'no', state), false);
  assert.equal(state.notesAlways, undefined);
});
