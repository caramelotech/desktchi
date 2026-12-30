// Help during the day, with no DOM or Tauri. pet.js shows the results.
// Notes come from the `notes_digest` command: title, date, open tasks, task and decision counts.
import { upcoming } from './ics.js';
import { locale, t } from './i18n.js';

export const HELP_LEVELS = ['off', 'light', 'on'];
export const WORK_DEFAULTS = { workStart: 8, workEnd: 18 };
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const FREE_MIN = 60;
const FORGOTTEN_DAYS = 7;
const GAP_MIN = [3, 15]; // a break between meetings only makes sense in a gap this long

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const pad = (n) => String(n).padStart(2, '0');
export const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dateOf = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const shortDate = (ymd, lang) => dateOf(ymd).toLocaleDateString(locale(lang), { month: 'short', day: 'numeric' });
const tx = (settings, key, vars) => t(settings.lang ?? 'en', key, vars, settings.pet);
const allowed = (settings, state, kind, level) =>
  HELP_LEVELS.indexOf(settings.help) >= HELP_LEVELS.indexOf(level) && !(state.helpOff ?? []).includes(kind);

// Working hours from the settings, always a valid range.
export function workHours(settings) {
  const s = Number.isInteger(settings.workStart) ? settings.workStart : WORK_DEFAULTS.workStart;
  const e = Number.isInteger(settings.workEnd) ? settings.workEnd : WORK_DEFAULTS.workEnd;
  return s >= 0 && e <= 24 && s < e ? [s, e] : [WORK_DEFAULTS.workStart, WORK_DEFAULTS.workEnd];
}

const at = (now, hour) => {
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  return d;
};
const mine = (notes, settings) =>
  settings.myName?.trim() ? notes.flatMap((n) => n.open.map((t) => ({ ...t, note: n }))).filter((t) => same(t.owner, settings.myName)) : [];

// One line for the meeting alert: what is still open from the last meeting with the same title.
export function meetingContext(alert, notes, settings, state) {
  if (!allowed(settings, state, 'context', 'light')) return null;
  const today = dayOf(alert.start);
  const last = notes.filter((n) => same(n.title, alert.title) && n.date < today).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!last?.open.length) return null;
  const items = last.open.slice(0, 2).map((t) => (t.owner ? `${t.owner}: ${t.text}` : t.text));
  const more = last.open.length > 2 ? ` (+${last.open.length - 2})` : '';
  return tx(settings, 'help.context', { date: shortDate(last.date, settings.lang), items: items.join('; '), more });
}

// First free stretch of at least an hour between now and the end of the working day.
export function freeTime(events, now, workEnd = WORK_DEFAULTS.workEnd) {
  const end = at(now, workEnd);
  let cursor = new Date(now);
  for (const e of upcoming(events, new Date(now - DAY / 2), end)) {
    const finish = new Date(e.start.getTime() + (e.duration ?? 30 * MIN));
    if (finish <= cursor) continue;
    if (e.start - cursor >= FREE_MIN * MIN) return [cursor, e.start];
    cursor = finish;
  }
  return end - cursor >= FREE_MIN * MIN ? [cursor, end] : null;
}

// The summary of the day: once, from the start of the working day. Changes state.
export function dailyBrief(events, notes, settings, state, now) {
  if (!allowed(settings, state, 'brief', 'on')) return null;
  const [start, end] = workHours(settings);
  const d = new Date(now);
  if (d.getHours() < start || d.getHours() >= end || state.briefDay === dayOf(d)) return null;
  state.briefDay = dayOf(d);
  const left = upcoming(events, d, at(now, 24)).length;
  const free = freeTime(events, now, end);
  const lines = [
    left ? tx(settings, 'help.left', { n: left }) : tx(settings, 'help.noneLeft'),
    free ? tx(settings, 'help.free', { from: clock(free[0]), to: clock(free[1]) }) : tx(settings, 'help.noFree', { end }),
  ];
  if (settings.myName?.trim()) {
    const n = mine(notes, settings).length;
    lines.push(n ? tx(settings, 'help.mine', { n }) : tx(settings, 'help.mineNone'));
  }
  return lines;
}

// Tasks with the person's name open for a week or more: once a day, the oldest first.
export function forgottenTasks(notes, settings, state, now) {
  if (!allowed(settings, state, 'forgotten', 'on')) return null;
  const [start, end] = workHours(settings);
  const d = new Date(now);
  if (d.getHours() < start || d.getHours() >= end || state.forgottenDay === dayOf(d)) return null;
  const old = mine(notes, settings)
    .map((t) => ({ ...t, days: Math.floor((at(now, 0) - dateOf(t.note.date)) / DAY) }))
    .filter((t) => t.days >= FORGOTTEN_DAYS)
    .sort((a, b) => b.days - a.days);
  if (!old.length) return null;
  state.forgottenDay = dayOf(d);
  const [first] = old;
  return [
    tx(settings, 'help.forgotten', { days: first.days, text: first.text, title: first.note.title, date: shortDate(first.note.date, settings.lang) }),
    ...(old.length > 1 ? [tx(settings, 'help.forgottenMore', { n: old.length - 1 })] : []),
  ];
}

// The end of the day: in the last hour of the working day, once, if anything happened.
export function endOfDay(events, notes, settings, state, now) {
  if (!allowed(settings, state, 'endofday', 'on')) return null;
  const [, end] = workHours(settings);
  const d = new Date(now);
  if (now < at(now, end) - 60 * MIN || now >= at(now, end) || state.endDay === dayOf(d)) return null;
  const today = notes.filter((n) => n.date === dayOf(d));
  const meetings = upcoming(events, at(now, 0), d).length;
  if (!meetings && !today.length) return null;
  state.endDay = dayOf(d);
  const decisions = today.reduce((sum, n) => sum + (n.decisions ?? 0), 0);
  const tasks = today.reduce((sum, n) => sum + (n.tasks ?? 0), 0);
  const lines = [tx(settings, 'help.day', { meetings: tx(settings, 'help.meetings', { n: meetings }), notes: tx(settings, 'help.notes', { n: today.length }) })];
  if (today.length) {
    lines.push(tx(settings, 'help.dayNotes', { decisions: tx(settings, 'help.decisions', { n: decisions }), tasks: tx(settings, 'help.tasks', { n: tasks }) }));
  }
  const open = mine(today, settings).length;
  if (open) lines.push(tx(settings, 'help.dayMine', { n: open }));
  return lines;
}

// Right after a meeting ends, when the next one starts in 3 to 15 minutes: a short break.
// Once per gap; `session.gaps` remembers which ones were already announced.
export function meetingGap(events, settings, state, session, now) {
  if (!allowed(settings, state, 'gap', 'on')) return null;
  const today = upcoming(events, new Date(now - DAY / 2), new Date(now + DAY / 2));
  for (let i = 0; i + 1 < today.length; i++) {
    const prev = today[i];
    const next = today[i + 1];
    const ended = prev.start.getTime() + (prev.duration ?? 30 * MIN);
    const gap = (next.start - ended) / MIN;
    if (now < ended || now >= ended + 2 * MIN || gap < GAP_MIN[0] || gap > GAP_MIN[1]) continue;
    const key = `${prev.uid}|${prev.start.getTime()}`;
    session.gaps ??= new Set();
    if (session.gaps.has(key)) return null;
    session.gaps.add(key);
    const mins = Math.round((next.start - now) / MIN);
    return tx(settings, 'help.gap', { mins, title: next.summary || tx(settings, 'help.nextMeeting') });
  }
  return null;
}

// "Don't show this again" for one kind of help.
export function turnOffHelp(kind, state) {
  state.helpOff = [...new Set([...(state.helpOff ?? []), kind])];
}
