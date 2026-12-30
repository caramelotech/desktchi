import { test } from 'node:test';
import assert from 'node:assert/strict';
import rrule from 'rrule';

globalThis.rrule = rrule;
const { parseIcs, parseIcsDate, upcoming } = await import('../src/ics.js');

const ics = (body) => `BEGIN:VCALENDAR\r\n${body.trim().split('\n').map((l) => l.trim()).join('\r\n')}\r\nEND:VCALENDAR`;

test('parses UTC, TZID and skips all-day dates', () => {
  assert.equal(parseIcsDate('20261218T150000Z').toISOString(), '2026-12-18T15:00:00.000Z');
  assert.equal(parseIcsDate('20261218T120000', ['TZID=America/Sao_Paulo']).toISOString(), '2026-12-18T15:00:00.000Z');
  assert.equal(parseIcsDate('20260701T090000', ['TZID=Europe/London']).toISOString(), '2026-07-01T08:00:00.000Z');
  assert.equal(parseIcsDate('20261218', ['VALUE=DATE']), null);
});

test('reads summary, ignores VALARM summary and cancelled events', () => {
  const events = parseIcs(ics(`
    BEGIN:VEVENT
    UID:a
    DTSTART:20261218T150000Z
    SUMMARY:Design review\\, round 2
    BEGIN:VALARM
    SUMMARY:Alarm text
    END:VALARM
    END:VEVENT
    BEGIN:VEVENT
    UID:b
    DTSTART:20261218T160000Z
    SUMMARY:Gone
    STATUS:CANCELLED
    END:VEVENT
  `));
  assert.equal(events.length, 1);
  assert.equal(events[0].summary, 'Design review, round 2');
});

test('unfolds long lines', () => {
  const [e] = parseIcs('BEGIN:VEVENT\r\nDTSTART:20261218T150000Z\r\nSUMMARY:Long\r\n  title\r\nEND:VEVENT');
  assert.equal(e.summary, 'Long title');
});

test('expands weekly BYDAY rules with exdates and moved occurrences', () => {
  const events = parseIcs(ics(`
    BEGIN:VEVENT
    UID:standup
    DTSTART:20261207T120000Z
    RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR
    EXDATE:20261209T120000Z
    SUMMARY:Standup
    END:VEVENT
    BEGIN:VEVENT
    UID:standup
    RECURRENCE-ID:20261211T120000Z
    DTSTART:20261211T140000Z
    SUMMARY:Standup (moved)
    END:VEVENT
  `));
  const got = upcoming(events, new Date('2026-12-07T00:00:00Z'), new Date('2026-12-14T23:00:00Z'))
    .map((e) => `${e.start.toISOString().slice(0, 16)} ${e.summary}`);
  assert.deepEqual(got, [
    '2026-12-07T12:00 Standup',
    '2026-12-11T14:00 Standup (moved)',
    '2026-12-14T12:00 Standup',
  ]);
});

test('respects INTERVAL, COUNT and UNTIL', () => {
  const [daily] = parseIcs(ics(`
    BEGIN:VEVENT
    DTSTART:20261201T100000Z
    RRULE:FREQ=DAILY;INTERVAL=2;COUNT=3
    END:VEVENT
  `));
  const days = upcoming([daily], new Date('2026-11-30Z'), new Date('2026-12-31Z')).map((e) => e.start.getUTCDate());
  assert.deepEqual(days, [1, 3, 5]);

  const [weekly] = parseIcs(ics(`
    BEGIN:VEVENT
    DTSTART:20261201T100000Z
    RRULE:FREQ=WEEKLY;UNTIL=20261215T235959Z
    END:VEVENT
  `));
  assert.equal(upcoming([weekly], new Date('2026-11-30Z'), new Date('2026-12-31Z')).length, 3);
});

const startsIn = (events, from, to) => upcoming(parseIcs(ics(events)), new Date(from), new Date(to))
  .map((e) => e.start.toISOString().slice(0, 10));

test('expands monthly rules: day of month, nth weekday, last weekday', () => {
  assert.deepEqual(startsIn(`
    BEGIN:VEVENT
    DTSTART:20260115T120000Z
    RRULE:FREQ=MONTHLY;BYMONTHDAY=15
    END:VEVENT
  `, '2026-11-01Z', '2027-01-31Z'), ['2026-11-15', '2026-12-15', '2027-01-15']);

  // 2nd Tuesday
  assert.deepEqual(startsIn(`
    BEGIN:VEVENT
    DTSTART:20260113T120000Z
    RRULE:FREQ=MONTHLY;BYDAY=2TU
    END:VEVENT
  `, '2026-11-01Z', '2027-01-31Z'), ['2026-11-10', '2026-12-08', '2027-01-12']);

  // last Friday
  assert.deepEqual(startsIn(`
    BEGIN:VEVENT
    DTSTART:20260130T120000Z
    RRULE:FREQ=MONTHLY;BYDAY=-1FR
    END:VEVENT
  `, '2026-11-01Z', '2027-01-31Z'), ['2026-11-27', '2026-12-25', '2027-01-29']);
});

test('monthly on the 31st skips shorter months', () => {
  assert.deepEqual(startsIn(`
    BEGIN:VEVENT
    DTSTART:20261031T120000Z
    RRULE:FREQ=MONTHLY
    END:VEVENT
  `, '2026-10-01Z', '2027-02-01Z'), ['2026-10-31', '2026-12-31', '2027-01-31']);
});

test('expands yearly rules and skips unreadable ones', () => {
  assert.deepEqual(startsIn(`
    BEGIN:VEVENT
    DTSTART:20240310T120000Z
    RRULE:FREQ=YEARLY
    END:VEVENT
    BEGIN:VEVENT
    DTSTART:20260310T120000Z
    RRULE:FREQ=NONSENSE
    END:VEVENT
  `, '2026-01-01Z', '2027-12-31Z'), ['2026-03-10', '2027-03-10']);
});

test('weekly rule keeps local wall-clock time across a DST change', () => {
  const [e] = parseIcs(ics(`
    BEGIN:VEVENT
    DTSTART;TZID=Europe/London:20261019T100000
    RRULE:FREQ=WEEKLY
    END:VEVENT
  `));
  const got = upcoming([e], new Date('2026-10-19Z'), new Date('2026-11-03Z')).map((x) => x.start.toISOString());
  if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Europe/London') {
    assert.deepEqual(got, ['2026-10-19T09:00:00.000Z', '2026-10-26T10:00:00.000Z', '2026-11-02T10:00:00.000Z']);
  } else {
    assert.equal(got.length, 3);
  }
});

test('keeps attendee names, never their addresses', () => {
  const [e] = parseIcs(ics(`
    BEGIN:VEVENT
    DTSTART:20261218T150000Z
    ATTENDEE;CN="Silva\\, Ana";ROLE=REQ-PARTICIPANT:mailto:ana@example.com
    ATTENDEE;CN=Bruno:mailto:bruno@example.com
    ATTENDEE:mailto:no-name@example.com
    END:VEVENT
  `));
  assert.deepEqual(e.attendees, ['Silva, Ana', 'Bruno']);
  assert.ok(!JSON.stringify(e).includes('@example.com'));
});

test('reads how long meetings last', () => {
  const [a, b, c] = parseIcs(ics(`
    BEGIN:VEVENT
    UID:a
    DTSTART:20261218T150000Z
    DTEND:20261218T163000Z
    END:VEVENT
    BEGIN:VEVENT
    UID:b
    DTSTART:20261218T150000Z
    DURATION:PT45M
    END:VEVENT
    BEGIN:VEVENT
    UID:c
    DTSTART:20261218T150000Z
    END:VEVENT
  `));
  assert.deepEqual([a.duration, b.duration, c.duration].map((ms) => ms / 60_000), [90, 45, 30]);
});
