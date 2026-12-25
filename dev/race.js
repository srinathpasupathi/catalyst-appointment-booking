'use strict';
// npm run race -- https://YOUR_APP_DOMAIN/server/booking_api
// Round 1: many visitors want one slot at the same moment. Exactly one may succeed.
// Round 2: they want services of different lengths that all overlap. At most one
// may succeed. All of them can be refused, because each can block another.
// It makes real appointments on your deployment and cancels them again.
const crypto = require('node:crypto');

const VISITORS = 10;
const base = (process.argv[2] || '').replace(/\/+$/, '');

async function call(path, body) {
  const response = await fetch(base + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

// Catalyst can refuse a request with 429 when too many run at once. That answer
// does not come from the function, so nothing was booked or cancelled.
async function patiently(path, body) {
  for (let attempt = 1; ; attempt++) {
    const answer = await call(path, body);
    if ((answer.status !== 429 && answer.status < 500) || attempt === 5) return answer;
    await new Promise((resolve) => setTimeout(resolve, attempt * 500));
  }
}

const slotsOf = async (service, day) => (await patiently(`/slots?service=${service}&day=${day}`)).body.slots || [];

// Sends all bookings at once, without retries, and cancels the ones that worked.
async function race(title, wishes) {
  const tokens = wishes.map(() => crypto.randomBytes(32).toString('base64url'));
  const results = await Promise.all(wishes.map(({ service, start }, i) => call('/appointments', {
    service, start, name: `Race test ${i}`, contact: 'race@example.com', token: tokens[i],
  })));
  const count = { booked: 0, taken: 0, throttled: 0, other: 0 };
  for (const [i, { status, body }] of results.entries()) {
    const kind = status === 201 ? 'booked' : status === 429 ? 'throttled' : body.error === 'slot_taken' ? 'taken' : 'other';
    count[kind]++;
    if (kind === 'other') console.log(`  unexpected answer: ${status} ${body.error || ''}`);
    // An unclear answer can still be a booking, so cancel that token too.
    if (kind === 'booked' || kind === 'other') {
      const cancelled = await patiently('/appointments/cancel', { token: tokens[i] });
      if (![200, 404].includes(cancelled.status)) console.log(`  could not cancel "Race test ${i}", look for it in the Appointments table`);
    }
  }
  console.log(`${title}: ${count.booked} booked, ${count.taken} slot taken, ${count.throttled} refused by Catalyst (429), ${count.other} other`);
  return count;
}

async function main() {
  if (!/^https?:\/\//.test(base)) throw new Error('Usage: npm run race -- https://YOUR_APP_DOMAIN/server/booking_api');
  const info = (await patiently('/info')).body;
  if (!info.services) throw new Error('This address did not answer like the booking function');
  let slot;
  for (let ms = Date.parse(info.firstDay); !slot && ms <= Date.parse(info.lastDay); ms += 86400000) {
    slot = (await slotsOf(info.services[0].id, new Date(ms).toISOString().slice(0, 10))).at(-1);
  }
  if (!slot) throw new Error('No free slot found');

  const same = await race(`${VISITORS} visitors, one slot`, Array(VISITORS).fill({ service: info.services[0].id, start: slot.start }));

  // Every appointment that covers the first quarter hour of that slot.
  const at = Date.parse(slot.start);
  const overlapping = [];
  for (const { id, minutes } of info.services) {
    for (const { start } of await slotsOf(id, slot.day)) {
      if (Date.parse(start) <= at && at < Date.parse(start) + minutes * 60000) overlapping.push({ service: id, start });
    }
  }
  if (!overlapping.length) throw new Error('The slot was not free again after round 1');
  const wishes = Array.from({ length: VISITORS }, (_, i) => overlapping[i % overlapping.length]);
  const mixed = await race(`${VISITORS} visitors, ${overlapping.length} overlapping choices`, wishes);

  // Only requests that reached the function took part in the race.
  const proven = [same, mixed].every((c) => c.booked + c.taken >= 2 && !c.other) && same.booked === 1;
  if (same.booked > 1 || mixed.booked > 1) console.log('PROBLEM: double booking');
  else console.log(proven ? 'OK: no double booking' : 'NOT PROVEN: too few clear answers, run it again');
  process.exitCode = proven && mixed.booked <= 1 ? 0 : 1;
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
