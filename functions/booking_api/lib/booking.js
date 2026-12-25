'use strict';
// The use cases. `store` is what lib/store.js returns.
const crypto = require('crypto');
const { AppError } = require('./errors');
const { isRealDay, bookableRange, cellsOf, possibleStarts, localDay, describe, MINUTE } = require('./schedule');

// After this long, a booking that never finished counts as abandoned.
const ABANDONED_AFTER = 10 * MINUTE;
// A booking that takes longer than this gives up. It must stay far below
// ABANDONED_AFTER, so that nobody clears the cells of a booking still running.
const GIVE_UP_AFTER = 1 * MINUTE;

const bad = (message) => new AppError(400, 'invalid_input', message);
const taken = () => new AppError(409, 'slot_taken', 'Someone else just booked this time. Please choose another one.');

function parseToken(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw bad('token must be 32 random bytes in base64url');
  // Only the hash is stored, so reading the table does not give anyone a working link.
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseText(value, name, max) {
  if (typeof value !== 'string') throw bad(`${name} is required`);
  const clean = value.replace(/\p{Cc}/gu, ' ').trim();
  if (!clean) throw bad(`${name} is required`);
  if (clean.length > max) throw bad(`${name} can have at most ${max} characters`);
  return clean;
}

function parseContact(value) {
  const contact = parseText(value, 'contact', 120);
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
  const isPhone = /^\+?[\d ().-]+$/.test(contact) && contact.replace(/\D/g, '').length >= 6;
  if (!isEmail && !isPhone) throw bad('contact must be an email address or a phone number');
  return contact;
}

function createBooking({ store, business, now = Date.now, log = console }) {
  const warn = (what, err) => log.error(`${what}: ${err.statusCode || ''} ${err.code || err.message}`);

  function findService(id) {
    const service = business.services.find((s) => s.id === id);
    if (!service) throw bad('Unknown service');
    return service;
  }

  function info() {
    const { first, last } = bookableRange(business, now());
    return {
      name: business.name,
      timeZone: business.timeZone,
      services: business.services.map(({ id, name, minutes }) => ({ id, name, minutes })),
      firstDay: first,
      lastDay: last,
    };
  }

  // A claim is a leftover when it no longer protects an appointment: the booking
  // was cancelled, or the request died half way. The age check matters. A young
  // claim without a finished appointment is a booking that is running right now.
  async function splitClaims(claims) {
    const ids = [...new Set(claims.map((c) => c.bookingId))];
    const holders = new Map((await store.findAppointmentsById(ids)).map((a) => [a.bookingId, a]));
    const isLeftover = (claim) => {
      const holder = holders.get(claim.bookingId);
      if (holder && holder.status === 'confirmed') return false;
      if (holder && holder.status === 'cancelled') return true;
      return now() - claim.claimedAt > ABANDONED_AFTER;
    };
    return { held: claims.filter((c) => !isLeftover(c)), leftover: claims.filter(isLeftover) };
  }

  async function freeSlots({ service: serviceId, day }) {
    const service = findService(serviceId);
    if (!isRealDay(day)) throw bad('day must be a real date, YYYY-MM-DD');
    const starts = possibleStarts(business, service, day, now());
    if (!starts.length) return [];
    const { held } = await splitClaims(await store.findClaimsByDay(day));
    const busy = new Set(held.map((c) => c.cell));
    return starts
      .filter((start) => !cellsOf(start, service.minutes).some((cell) => busy.has(cell)))
      .map((start) => describe(start, business.timeZone));
  }

  function present(appointment) {
    const service = business.services.find((s) => s.id === appointment.service);
    return {
      status: appointment.status,
      business: business.name,
      timeZone: business.timeZone,
      service: service ? service.name : appointment.service,
      minutes: appointment.minutes,
      name: appointment.name,
      canCancel: appointment.status === 'confirmed' && Date.parse(appointment.start) > now(),
      ...describe(Date.parse(appointment.start), business.timeZone),
    };
  }

  async function book(body) {
    const service = findService(body.service);
    const start = typeof body.start === 'string' ? Date.parse(body.start) : NaN;
    if (Number.isNaN(start) || new Date(start).toISOString() !== body.start) throw bad('start must be a UTC time from the slot list');
    const appointment = {
      // Also the owner token of every cell this request claims.
      bookingId: crypto.randomUUID(),
      tokenHash: parseToken(body.token),
      service: service.id,
      minutes: service.minutes,
      start: body.start,
      day: localDay(start, business.timeZone),
      name: parseText(body.name, 'name', 100),
      contact: parseContact(body.contact),
      status: 'pending',
      createdAt: now(),
    };

    // A repeat of a booking that worked must succeed even if the slot is now too close.
    const earlier = await store.findAppointmentByToken(appointment.tokenHash);
    if (earlier) return repeated(earlier, appointment);
    if (!possibleStarts(business, service, appointment.day, now()).includes(start)) {
      throw new AppError(409, 'not_bookable', 'This time cannot be booked. Please choose another one.');
    }
    await store.assertUniqueColumns();

    let rowId;
    try {
      rowId = await store.insertAppointment(appointment);
    } catch (err) {
      // Either a second request with this token was faster, or our own insert
      // worked, its answer got lost, and the SDK sent it again.
      const existing = await store.findAppointmentByToken(appointment.tokenHash);
      if (!existing) throw err;
      if (existing.bookingId !== appointment.bookingId) return repeated(existing, appointment);
      rowId = existing.rowId;
    }

    try {
      for (const cell of cellsOf(start, service.minutes)) await claim(cell, appointment);
      if (now() - appointment.createdAt > GIVE_UP_AFTER) throw new AppError(503, 'too_slow', 'Booking took too long. Please try again.');
      await store.setStatus(rowId, 'confirmed');
    } catch (err) {
      return undo(appointment, rowId, err);
    }
    return { created: true, appointment: present({ ...appointment, status: 'confirmed' }) };
  }

  // SlotClaims.slot_key is unique, so only one booking can hold a cell.
  async function claim(cell, appointment) {
    const row = { cell, day: appointment.day, bookingId: appointment.bookingId, claimedAt: appointment.createdAt };
    for (let attempt = 1; ; attempt++) {
      try {
        await store.insertClaim(row);
        return;
      } catch (err) {
        const existing = await store.findClaim(cell);
        if (!existing) throw err;
        // The SDK sends an insert again after a connection error, so the
        // "duplicate" can be our own row.
        if (existing.bookingId === appointment.bookingId) return;
        const { leftover } = await splitClaims([existing]);
        if (!leftover.length || attempt > 1) throw taken();
        // Delete exactly the row we looked at. If someone else replaced it
        // meanwhile, their row has another ROWID and is not touched.
        await store.deleteClaim(existing.rowId);
      }
    }
  }

  async function undo(appointment, rowId, reason) {
    // If saving "confirmed" worked and only the answer was lost, the visitor has a booking.
    const current = await store.findAppointmentByToken(appointment.tokenHash).catch(() => undefined);
    if (current && current.status === 'confirmed') return { created: true, appointment: present(current) };
    try {
      await releaseClaims(appointment.bookingId);
      await store.deleteAppointment(rowId);
    } catch (err) {
      // Not fatal: what is left counts as abandoned after ten minutes.
      warn('cleanup failed', err);
    }
    throw reason;
  }

  async function releaseClaims(bookingId) {
    for (const c of await store.findClaimsByBooking(bookingId)) await store.deleteClaim(c.rowId);
  }

  function repeated(existing, wanted) {
    const same = ['service', 'start', 'name', 'contact'].every((field) => existing[field] === wanted[field]);
    if (!same || existing.status === 'cancelled') throw new AppError(409, 'token_reused', 'This token was already used. Create a new one.');
    if (existing.status !== 'confirmed') {
      throw new AppError(409, 'in_progress', 'This booking is still being saved. Try again in a moment.');
    }
    return { created: false, appointment: present(existing) };
  }

  async function byToken(token) {
    const appointment = await store.findAppointmentByToken(parseToken(token));
    if (!appointment || appointment.status === 'pending') throw new AppError(404, 'not_found', 'No appointment for this link');
    return appointment;
  }

  async function cancel({ token }) {
    const appointment = await byToken(token);
    if (appointment.status === 'confirmed') {
      if (Date.parse(appointment.start) <= now()) throw new AppError(409, 'already_started', 'This appointment can no longer be cancelled here');
      await store.setStatus(appointment.rowId, 'cancelled');
    }
    // The appointment is cancelled from here on. If this fails, its claims are
    // recognised as leftovers and do not block anyone.
    await releaseClaims(appointment.bookingId).catch((err) => warn('could not release claims', err));
    return present({ ...appointment, status: 'cancelled' });
  }

  return { info, freeSlots, book, cancel, lookup: async ({ token }) => present(await byToken(token)) };
}

module.exports = { createBooking, ABANDONED_AFTER, GIVE_UP_AFTER };
