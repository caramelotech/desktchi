// Rules for breaks and meeting alerts, with no DOM or Tauri. pet.js shows the results.
import { upcoming } from './ics.js';

const SNOOZE_MS = 15 * 60_000;

// What lasts only while the app is open.
export const freshSession = () => ({
  testing: false, // break reminder started by the test button: never touches the real counter
  tookBreak: false,
  notified: new Set(),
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
    const title = e.summary || 'Untitled meeting';
    if (mins > 0 && !notified.has(`${key}|pre`)) {
      notified.add(`${key}|pre`);
      alerts.push({ meeting: key, text: `Meeting in ${mins} min: ${title}` });
    } else if (mins <= 0 && !notified.has(`${key}|now`)) {
      notified.add(`${key}|pre`).add(`${key}|now`);
      alerts.push({ meeting: key, text: `Meeting starting now: ${title}` });
    }
  }
  return alerts;
}
