'use strict';
// Opening hours, time zones and slots. No Catalyst calls, no I/O.
//
// Opening hours are clock times at the business. Everything else is a moment in
// UTC. Converting only the opening and closing times, and then counting in UTC,
// is what keeps the days right when the clocks change.
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const CELL_MINUTES = 15;
const CELL = CELL_MINUTES * MINUTE;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function readBusiness(raw) {
  const wrong = (message) => new Error(`business.json: ${message}`);
  if (!raw.name) throw wrong('name is missing');
  if (!raw.timeZone) throw wrong('timeZone is missing');
  try {
    new Intl.DateTimeFormat('en', { timeZone: raw.timeZone });
  } catch {
    throw wrong(`unknown timeZone ${raw.timeZone}`);
  }
  for (const field of ['minNoticeMinutes', 'maxDaysAhead']) {
    if (!Number.isInteger(raw[field]) || raw[field] < 0) throw wrong(`${field} must be a whole number`);
  }
  if (!Array.isArray(raw.services) || !raw.services.length) throw wrong('add at least one service');
  const ids = new Set();
  for (const s of raw.services) {
    if (!/^[a-z0-9-]{1,40}$/.test(s.id) || ids.has(s.id)) throw wrong(`service id "${s.id}" is invalid or used twice`);
    ids.add(s.id);
    if (!Number.isInteger(s.minutes) || s.minutes <= 0 || s.minutes % CELL_MINUTES) {
      throw wrong(`${s.id}: minutes must be a multiple of ${CELL_MINUTES}`);
    }
  }
  const unknown = Object.keys(raw.hours || {}).filter((day) => !WEEKDAYS.includes(day));
  if (unknown.length) throw wrong(`hours: use ${WEEKDAYS.join(', ')}, not "${unknown[0]}"`);
  const hours = {};
  for (const day of WEEKDAYS) {
    let previousEnd = -1;
    hours[day] = ((raw.hours || {})[day] || []).map((period) => {
      const [from, to] = period.map((time) => {
        const m = /^(\d{2}):(\d{2})$/.exec(time);
        const minutes = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        if (!(minutes <= 1440) || Number(m[2]) > 59 || minutes % CELL_MINUTES) throw wrong(`${day}: "${time}" is not a quarter-hour time`);
        return minutes;
      });
      if (!(to > from) || from < previousEnd) throw wrong(`${day}: opening hours must be in order and not overlap`);
      previousEnd = to;
      return [from, to];
    });
  }
  const closedDates = raw.closedDates || [];
  if (!closedDates.every(isRealDay)) throw wrong('closedDates must be real dates, YYYY-MM-DD');
  return { ...raw, hours, closedDates };
}

function isRealDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

const formatters = new Map();
// The clock at the business for a UTC moment, as if that clock were UTC.
function wallClock(ms, timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  const p = Object.fromEntries(formatters.get(timeZone).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

// Clock time to UTC. A time that happens twice means the first one. A time that
// the clocks jump over moves forward by the size of the jump.
function toUtc(day, minutes, timeZone) {
  const wall = Date.parse(`${day}T00:00:00Z`) + minutes * MINUTE;
  const offsets = [wall - DAY, wall + DAY].map((ms) => wallClock(ms, timeZone) - ms);
  const matches = offsets.map((offset) => wall - offset).filter((ms) => wallClock(ms, timeZone) === wall);
  return matches.length ? Math.min(...matches) : wall - offsets[0];
}

function localDay(ms, timeZone) {
  return new Date(wallClock(ms, timeZone)).toISOString().slice(0, 10);
}

function addDays(day, count) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
}

// The days a visitor may choose from.
function bookableRange(business, now) {
  const first = localDay(now, business.timeZone);
  return { first, last: addDays(first, business.maxDaysAhead) };
}

// The 15-minute cells an appointment covers. Two appointments overlap exactly
// when they share a cell, whatever their lengths.
function cellsOf(start, minutes) {
  if (start % CELL) throw new Error('Slots must start on a quarter hour');
  return Array.from({ length: minutes / CELL_MINUTES }, (_, i) => new Date(start + i * CELL).toISOString());
}

// Every start time on a day, before looking at existing appointments.
function possibleStarts(business, service, day, now) {
  const { first, last } = bookableRange(business, now);
  if (day < first || day > last || business.closedDates.includes(day)) return [];
  const weekday = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
  const earliest = now + business.minNoticeMinutes * MINUTE;
  const starts = [];
  for (const [open, close] of business.hours[weekday]) {
    const end = toUtc(day, close, business.timeZone);
    for (let t = toUtc(day, open, business.timeZone); t + service.minutes * MINUTE <= end; t += CELL) {
      if (t >= earliest) starts.push(t);
    }
  }
  return starts;
}

function describe(ms, timeZone) {
  const wall = wallClock(ms, timeZone);
  const offset = (wall - ms) / MINUTE;
  const pad = (n) => String(n).padStart(2, '0');
  const local = new Date(wall).toISOString();
  const size = Math.abs(offset);
  return {
    start: new Date(ms).toISOString(),
    day: local.slice(0, 10),
    time: local.slice(11, 16),
    utcOffset: `${offset < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}:${pad(size % 60)}`,
  };
}

module.exports = { readBusiness, isRealDay, toUtc, localDay, addDays, bookableRange, cellsOf, possibleStarts, describe, MINUTE };
