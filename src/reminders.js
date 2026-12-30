// Rules for breaks and meeting alerts, with no DOM or Tauri. pet.js shows the results.
import { upcoming } from './ics.js';
import { t } from './i18n.js';

const SNOOZE_MS = 15 * 60_000;

// What lasts only while the app is open.
export const freshSession = () => ({
  testing: false, // break reminder started by the test button: never touches the real counter
  tookBreak: false,
  notified: new Set(),
  askedNotes: new Set(), // meeting occurrences already asked "take notes?"
});

const overLimit = (state, settings) => state.activeSeconds >= settings.maxHours * 3600;

// Counts the time since the last check and says what the pet should do. Changes state and session.
export function checkBreak(state, session, settings, { now, idle, elapsed, reminding }) {
  const away = idle >= settings.breakMinutes * 60;
  let welcomeBack = false;
  if (away) {
    if (reminding || overLimit(state, settings)) session.tookBreak = true;
    session.testing = false;
    state.activeSeconds = 0;
    state.snoozeUntil = 0;
  } else {
    welcomeBack = session.tookBreak;
    session.tookBreak = false;
    state.activeSeconds += elapsed;
  }
  return {
    away,
    welcomeBack,
    remind: session.testing || (state.hatched && overLimit(state, settings) && now >= state.snoozeUntil),
    seconds: session.testing ? settings.maxHours * 3600 : state.activeSeconds,
  };
}

// Returns false when it only ended a test, with nothing to snooze.
export function snooze(state, session, settings, now) {
  const onlyTest = session.testing && !overLimit(state, settings);
  session.testing = false;
  if (!onlyTest) state.snoozeUntil = now + SNOOZE_MS;
  return !onlyTest;
}

// Alerts to show now. Each meeting is announced once before it starts and once at the start.
export function meetingAlerts(events, session, settings, now) {
  const { notified } = session;
  const alerts = [];
  const soon = upcoming(events, new Date(now - 60_000), new Date(now + settings.remindMinutes * 60_000));
  for (const e of soon) {
    const key = `${e.uid}|${e.start.getTime()}`;
    const mins = Math.round((e.start - now) / 60_000);
    const lang = settings.lang ?? 'en';
    const title = e.summary || t(lang, 'meeting.untitled');
    const meeting = { meeting: key, uid: e.uid, title, start: e.start, recurring: Boolean(e.rrule), attendees: e.attendees ?? [] };
    if (mins > 0 && !notified.has(`${key}|pre`)) {
      notified.add(`${key}|pre`);
      alerts.push({ ...meeting, text: t(lang, 'meeting.soon', { mins, title }) });
    } else if (mins <= 0 && !notified.has(`${key}|now`)) {
      notified.add(`${key}|pre`).add(`${key}|now`);
      alerts.push({ ...meeting, text: t(lang, 'meeting.now', { title }) });
    }
  }
  return alerts;
}

// ---- Meeting notes (RFC 001, phase 1) ----

// What to do about notes for a meeting alert: null (nothing), 'ask' or 'record'.
// Asks once per occurrence and only while notes are on. A recurring meeting the person set to
// "always" starts recording on its own; that choice is only ever made by the person.
export function notesOffer(alert, settings, state, session, { recording = false } = {}) {
  if (!settings.notes || recording || !alert.uid) return null;
  if (session.askedNotes.has(alert.meeting)) return null;
  session.askedNotes.add(alert.meeting);
  if (alert.recurring && state.notesAlways?.includes(alert.uid)) return 'record';
  return 'ask';
}

// Answers the person can give. "always" exists only for recurring meetings.
export const notesAnswers = (alert) => (alert.recurring ? ['yes', 'no', 'always'] : ['yes', 'no']);

// Saves the answer and says whether to record now.
export function answerNotes(alert, answer, state) {
  if (!notesAnswers(alert).includes(answer)) return false;
  if (answer === 'always') state.notesAlways = [...new Set([...(state.notesAlways ?? []), alert.uid])];
  return answer !== 'no';
}

export function stopAlwaysNotes(uid, state) {
  state.notesAlways = (state.notesAlways ?? []).filter((u) => u !== uid);
}
