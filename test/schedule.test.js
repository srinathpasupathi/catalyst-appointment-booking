'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readBusiness, toUtc, localDay, bookableRange, cellsOf, possibleStarts, describe } = require('../functions/booking_api/lib/schedule');
const example = require('./business.example.json');

const everyDay = (periods) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, periods]));
const business = (change) => readBusiness({ ...example, minNoticeMinutes: 0, maxDaysAhead: 400, closedDates: [], ...change });
const short = { minutes: 15 };
const iso = (ms) => new Date(ms).toISOString();
const JAN = Date.parse('2027-01-01T00:00:00Z');

test('your business.json is valid', () => { readBusiness(require('../functions/booking_api/business.json')); });

test('wrong settings are refused at start', () => {
  const wrong = [
    { name: '' }, { timeZone: 'Mars/Olympus' }, { timeZone: undefined }, { minNoticeMinutes: -1 }, { maxDaysAhead: '60' }, { services: [] },
    { services: [{ id: 'a', name: 'A', minutes: 20 }] }, { services: [{ id: "a'", name: 'A', minutes: 15 }] },
    { services: [{ id: 'a', name: 'A', minutes: 15 }, { id: 'a', name: 'B', minutes: 15 }] },
    { hours: { monday: [['09:00', '10:00']] } }, { hours: { mon: [['09:00', '09:00']] } }, { hours: { mon: [['09:10', '10:00']] } },
    { hours: { mon: [['09:00', '25:00']] } }, { hours: { mon: [['09:00']] } }, { hours: { mon: [['09:00', '12:00'], ['11:00', '13:00']] } },
    { closedDates: ['2027-02-30'] },
  ];
  for (const change of wrong) assert.throws(() => business(change), /business\.json/, JSON.stringify(change));
});

test('nine o\'clock stays nine o\'clock when the clocks change', () => {
  assert.equal(iso(toUtc('2027-03-27', 540, 'Europe/London')), '2027-03-27T09:00:00.000Z');
  assert.equal(iso(toUtc('2027-03-28', 540, 'Europe/London')), '2027-03-28T08:00:00.000Z');
  assert.equal(iso(toUtc('2027-10-31', 540, 'Europe/London')), '2027-10-31T09:00:00.000Z');
  assert.equal(iso(toUtc('2027-07-01', 540, 'Asia/Kolkata')), '2027-07-01T03:30:00.000Z');
  assert.equal(iso(toUtc('2027-07-01', 540, 'America/New_York')), '2027-07-01T13:00:00.000Z');
  assert.equal(iso(toUtc('2027-07-01', 540, 'Pacific/Kiritimati')), '2027-06-30T19:00:00.000Z');
});

test('a time that does not exist moves forward, a time that happens twice is the first one', () => {
  // New York: 02:30 is skipped on 14 March 2027, 01:30 happens twice on 7 November 2027.
  assert.equal(describe(toUtc('2027-03-14', 150, 'America/New_York'), 'America/New_York').time, '03:30');
  assert.equal(iso(toUtc('2027-11-07', 90, 'America/New_York')), '2027-11-07T05:30:00.000Z');
});

test('spring: the skipped hour is not offered', () => {
  const b = business({ timeZone: 'America/New_York', hours: everyDay([['01:00', '04:00']]) });
  const slots = possibleStarts(b, short, '2027-03-14', JAN).map((ms) => describe(ms, b.timeZone));
  assert.deepEqual(slots.map((s) => s.time), ['01:00', '01:15', '01:30', '01:45', '03:00', '03:15', '03:30', '03:45']);
  assert.equal(slots[3].utcOffset, '-05:00');
  assert.equal(slots[4].utcOffset, '-04:00');
  assert.equal(possibleStarts(b, short, '2027-03-15', JAN).length, 12);
});

test('autumn: the repeated hour is offered twice, as different moments', () => {
  const b = business({ timeZone: 'America/New_York', hours: everyDay([['00:30', '02:30']]) });
  const slots = possibleStarts(b, short, '2027-11-07', JAN).map((ms) => describe(ms, b.timeZone));
  assert.equal(slots.length, 12);
  assert.equal(new Set(slots.map((s) => s.start)).size, 12);
  assert.deepEqual(slots.filter((s) => s.time === '01:30').map((s) => s.utcOffset), ['-04:00', '-05:00']);
  assert.ok(slots.every((s) => s.day === '2027-11-07'));
});

test('a long appointment over the clock change lasts its real length', () => {
  const b = business({ timeZone: 'America/New_York', hours: everyDay([['01:00', '04:00']]) });
  const starts = possibleStarts(b, { minutes: 60 }, '2027-03-14', JAN).map((ms) => describe(ms, b.timeZone).time);
  assert.deepEqual(starts, ['01:00', '01:15', '01:30', '01:45', '03:00']);
});

test('a half-hour clock change works too', () => {
  const b = business({ timeZone: 'Australia/Lord_Howe', hours: everyDay([['01:00', '03:00']]) });
  assert.equal(possibleStarts(b, short, '2027-10-03', JAN).length, 6);
  assert.equal(possibleStarts(b, short, '2027-04-04', JAN).length, 10);
});

test('a whole day has 92, 96 or 100 quarter hours', () => {
  const b = business({ hours: everyDay([['00:00', '24:00']]) });
  assert.deepEqual(['2027-03-28', '2027-06-01', '2027-10-31'].map((day) => possibleStarts(b, short, day, JAN).length), [92, 96, 100]);
});

test('an appointment must end by closing time and must not run into the break', () => {
  const b = business({ hours: everyDay([['09:00', '10:00'], ['11:00', '11:30']]) });
  const times = possibleStarts(b, { minutes: 45 }, '2027-02-01', JAN).map((ms) => describe(ms, b.timeZone).time);
  assert.deepEqual(times, ['09:00', '09:15']);
});

test('closed days, notice and the last bookable day', () => {
  const b = business({ minNoticeMinutes: 60, maxDaysAhead: 7, closedDates: ['2027-02-03'], hours: { mon: [['09:00', '12:00']], wed: [['09:00', '12:00']] } });
  const now = Date.parse('2027-02-01T09:20:00Z');
  assert.equal(describe(possibleStarts(b, short, '2027-02-01', now)[0], b.timeZone).time, '10:30');
  for (const day of ['2027-02-02', '2027-02-03', '2027-01-25', '2027-02-10']) assert.deepEqual(possibleStarts(b, short, day, now), [], day);
  assert.equal(possibleStarts(b, short, '2027-02-08', now).length, 12);
});

test('today is the day at the business, not in UTC', () => {
  const now = Date.parse('2027-02-01T23:30:00Z');
  assert.equal(localDay(now, 'Asia/Kolkata'), '2027-02-02');
  assert.equal(bookableRange(business({ timeZone: 'Asia/Kolkata', maxDaysAhead: 1 }), now).last, '2027-02-03');
  assert.equal(bookableRange(business({ timeZone: 'America/New_York' }), now).first, '2027-02-01');
});

test('appointments of any length share a cell exactly when they overlap', () => {
  const at = (time, minutes) => cellsOf(Date.parse(`2027-02-01T${time}:00Z`), minutes);
  const overlap = (a, b) => a.some((cell) => b.includes(cell));
  assert.equal(at('09:00', 60).length, 4);
  assert.equal(overlap(at('09:00', 60), at('09:45', 15)), true);
  assert.equal(overlap(at('09:00', 60), at('08:45', 30)), true);
  assert.equal(overlap(at('09:00', 60), at('10:00', 60)), false);
  assert.throws(() => at('09:05', 15));
});
