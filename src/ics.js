// Minimal .ics reader: one-off events plus DAILY/WEEKLY recurring events.
// shortcut: MONTHLY/YEARLY rules are skipped, use a real RRULE library (e.g. rrule) if users need them.

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const DAY_MS = 86_400_000;

// Offset (ms) of a time zone from UTC at a given instant. Throws on unknown zone names.
function tzOffset(ts, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(ts);
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ts;
}

// Returns a Date, or null for all-day dates (meetings only).
export function parseIcsDate(value, params = []) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  if (m[7]) return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  const tz = params.find((p) => p.startsWith('TZID='))?.slice(5).replace(/^"|"$/g, '');
  if (tz) {
    try {
      const guess = Date.UTC(y, mo - 1, d, h, mi, s);
      const first = guess - tzOffset(guess, tz);
      return new Date(guess - tzOffset(first, tz));
    } catch {
      // Unknown zone name (e.g. Outlook's Windows names): fall back to the computer's local time.
    }
  }
  return new Date(y, mo - 1, d, h, mi, s);
}

const unescapeText = (v) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');

export function parseIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let cur = null;
  let nested = 0; // inside VALARM etc.
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; nested = 0; continue; }
    if (line === 'END:VEVENT') { if (cur?.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    if (line.startsWith('BEGIN:')) { nested++; continue; }
    if (line.startsWith('END:')) { nested--; continue; }
    if (nested) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';');
    const value = line.slice(i + 1);
    if (name === 'DTSTART') cur.start = parseIcsDate(value, params);
    else if (name === 'SUMMARY') cur.summary = unescapeText(value);
    else if (name === 'UID') cur.uid = value;
    else if (name === 'RRULE') cur.rrule = value;
    else if (name === 'RECURRENCE-ID') cur.recurrenceId = parseIcsDate(value, params);
    else if (name === 'EXDATE') value.split(',').forEach((v) => cur.exdates.push(parseIcsDate(v, params)?.getTime()));
    else if (name === 'STATUS' && value === 'CANCELLED') cur.cancelled = true;
  }
  // A moved or cancelled single occurrence replaces that date of its recurring series.
  for (const e of events) {
    if (!e.recurrenceId) continue;
    const master = events.find((m) => m.rrule && m.uid === e.uid);
    master?.exdates.push(e.recurrenceId.getTime());
  }
  return events.filter((e) => !e.cancelled && e.start);
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// Occurrences that start within [from, to], sorted by start.
export function upcoming(events, from, to) {
  const out = [];
  for (const e of events) {
    if (!e.rrule) {
      if (e.start >= from && e.start <= to) out.push(e);
      continue;
    }
    const r = Object.fromEntries(e.rrule.split(';').map((p) => p.split('=')));
    if (r.FREQ !== 'DAILY' && r.FREQ !== 'WEEKLY') continue;
    const interval = Number(r.INTERVAL || 1);
    const until = r.UNTIL ? parseIcsDate(r.UNTIL.length === 8 ? `${r.UNTIL}T235959` : r.UNTIL) : null;
    const count = r.COUNT ? Number(r.COUNT) : Infinity;
    const days = r.BYDAY ? r.BYDAY.split(',').map((d) => DAYS.indexOf(d.slice(-2))) : [e.start.getDay()];
    const firstDay = startOfDay(e.start);
    const mondayOffset = (e.start.getDay() + 6) % 7;
    let n = 0;
    for (const t = new Date(e.start); t <= to; t.setDate(t.getDate() + 1)) {
      const dayIndex = Math.round((startOfDay(t) - firstDay) / DAY_MS);
      const match = r.FREQ === 'DAILY'
        ? dayIndex % interval === 0
        : Math.floor((dayIndex + mondayOffset) / 7) % interval === 0 && days.includes(t.getDay());
      if (!match) continue;
      if (until && t > until) break;
      if (++n > count) break;
      if (t >= from && !e.exdates.includes(t.getTime())) out.push({ ...e, start: new Date(t) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
