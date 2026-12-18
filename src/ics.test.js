import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs, parseIcsDate, upcoming } from './ics.js';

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
