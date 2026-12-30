// Minimal .ics reader. Recurring events are expanded with rrule (src/vendor/rrule.min.js,
// loaded as a global by the page; tests set globalThis.rrule themselves).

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

// "PT1H30M", "P1D", "PT45M": enough for meetings. Returns ms, or undefined.
function parseDuration(v) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v);
  if (!m) return undefined;
  const [w, d, h, mi, s] = m.slice(1).map((x) => Number(x || 0));
  return ((((w * 7 + d) * 24 + h) * 60 + mi) * 60 + s) * 1000;
}

const unescapeText = (v) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');

export function parseIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let cur = null;
  let nested = 0; // inside VALARM etc.
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [], attendees: [] }; nested = 0; continue; }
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
    else if (name === 'DTEND') cur.endAt = parseIcsDate(value, params);
    else if (name === 'DURATION') cur.duration = parseDuration(value);
    else if (name === 'SUMMARY') cur.summary = unescapeText(value);
    else if (name === 'UID') cur.uid = value;
    else if (name === 'RRULE') cur.rrule = value;
    else if (name === 'ATTENDEE') {
      // Names only: the e-mail addresses stay out of the pet and of the notes.
      const cn = params.find((p) => p.startsWith('CN='))?.slice(3).replace(/^"|"$/g, '');
      if (cn) cur.attendees.push(unescapeText(cn));
    }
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
  // Every occurrence keeps the length of the first one. Without an end, a meeting counts as 30 minutes.
  for (const e of events) {
    if (e.duration === undefined) e.duration = e.endAt && e.start && e.endAt > e.start ? e.endAt - e.start : 30 * 60_000;
    delete e.endAt;
  }
  return events.filter((e) => !e.cancelled && e.start);
}

// rrule works in "floating" time: wall-clock values stored as UTC. Recurrences follow the
// computer's local wall clock, so a 10:00 weekly meeting stays at 10:00 across DST changes.
const toFloating = (d) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
const fromFloating = (d) => new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());

function occurrences(e, from, to) {
  const { RRule } = globalThis.rrule;
  const options = RRule.parseString(e.rrule);
  const until = /UNTIL=([^;]+)/.exec(e.rrule)?.[1];
  if (until) {
    // Date-only UNTIL includes that whole day.
    const end = parseIcsDate(until.length === 8 ? `${until}T235959` : until);
    if (end) options.until = toFloating(end);
  }
  const rule = new RRule({ ...options, dtstart: toFloating(e.start) });
  return rule.between(toFloating(from), toFloating(to), true).map(fromFloating);
}

// Occurrences that start within [from, to], sorted by start.
export function upcoming(events, from, to) {
  const out = [];
  for (const e of events) {
    if (!e.rrule) {
      if (e.start >= from && e.start <= to) out.push(e);
      continue;
    }
    let dates;
    try {
      dates = occurrences(e, from, to);
    } catch {
      continue; // A rule rrule can't read: skip that event, keep the others.
    }
    for (const start of dates) {
      if (!e.exdates.includes(start.getTime())) out.push({ ...e, start });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
