'use strict';
// The real handler and the real @zcatalyst packages, against a fake Catalyst API.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createFakeCatalyst, catalystHeaders } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/fixtures');
const { createHandler } = require('../functions/booking_api/lib/app');
const { readBusiness } = require('../functions/booking_api/lib/schedule');
const example = require('./business.example.json');

const STORE = require.resolve('../functions/booking_api/lib/store');
const DAY = '2027-02-01'; // A Monday. London is on UTC in February.
const NINE = `${DAY}T09:00:00.000Z`;
const HALF_PAST = `${DAY}T09:30:00.000Z`;
const MINUTE = 60 * 1000;
const logged = [];
let clock;
let fake;
let server;
let base;

async function startApi() {
  delete require.cache[STORE];
  const handler = createHandler({
    getStore: require(STORE).getStore, business: readBusiness(example), now: () => clock, log: { error: (line) => logged.push(line) },
  });
  server = http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders());
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}
const stopApi = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });

before(async () => {
  fake = createFakeCatalyst({ tables: structuredClone(TABLES) });
  await fake.start();
  await startApi();
});
after(async () => { await stopApi(); await fake.stop(); });
beforeEach(() => {
  clock = Date.parse('2027-01-31T12:00:00Z');
  fake.rows.Appointments.length = 0;
  fake.rows.SlotClaims.length = 0;
  fake.log.length = 0;
  fake.intercept = async () => undefined;
  logged.length = 0;
});

async function call(method, route, body, headers = {}) {
  const response = await fetch(base + route, {
    method,
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    body: typeof body === 'string' ? body : body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
const request = (change) => ({
  service: 'checkup', start: NINE, name: "Ana O'Neil", contact: 'ana@example.com', token: crypto.randomBytes(32).toString('base64url'), ...change,
});
const book = (change) => call('POST', '/appointments', request(change));
const cancel = (token) => call('POST', '/appointments/cancel', { token });
const freeTimes = async (service = 'follow-up') => (await call('GET', `/slots?service=${service}&day=${DAY}`)).body.slots.map((s) => s.time);
const isInsert = (table) => ({ method, path: p }) => method === 'POST' && p === `/table/${table}/row`;
const isClaim = isInsert('SlotClaims');
const isConfirm = ({ method, path: p }) => method === 'PATCH' && p === '/table/Appointments/row';
// Holds back every claim until `count` of them are waiting.
function holdClaims(count) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let waiting = 0;
  fake.intercept = async (r) => { if (isClaim(r)) { if (++waiting >= count) release(); await gate; } };
}

test('info and slots are public and contain nothing about visitors', async () => {
  const { body } = await call('GET', '/info');
  assert.equal(body.timeZone, 'Europe/London');
  assert.equal(body.firstDay, '2027-01-31');
  await book();
  const slots = await call('GET', `/slots?service=checkup&day=${DAY}`);
  assert.doesNotMatch(JSON.stringify(slots.body), /Ana|example\.com/);
  assert.deepEqual(slots.body.slots[0], { start: HALF_PAST, day: DAY, time: '09:30', utcOffset: '+00:00' });
});

test('a booking takes its time for services of every length', async () => {
  assert.equal((await freeTimes()).slice(0, 3).join(), '09:00,09:15,09:30');
  const { status, body } = await book();
  assert.equal(status, 201);
  assert.equal(body.status, 'confirmed');
  assert.equal(body.time, '09:00');
  assert.equal((await freeTimes())[0], '09:30');
  assert.equal((await freeTimes('consultation'))[0], '09:30');
  assert.equal((await book({ service: 'follow-up', start: `${DAY}T09:15:00.000Z` })).body.error, 'slot_taken');
  assert.equal((await book({ start: HALF_PAST })).status, 201);
});

test('race: ten visitors want the same slot, one gets it', async () => {
  holdClaims(10);
  const results = await Promise.all(Array.from({ length: 10 }, () => book()));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, ...Array(9).fill(409)]);
  assert.equal(fake.rows.Appointments.length, 1);
  assert.equal(fake.rows.SlotClaims.length, 2);
});

test('race: overlapping services of different lengths cannot both win', async () => {
  holdClaims(2);
  const results = await Promise.all([book({ service: 'consultation' }), book({ start: HALF_PAST })]);
  const won = results.filter((r) => r.status === 201).length;
  assert.equal(won, 1);
  const bookings = new Set(fake.rows.SlotClaims.map((c) => c.booking_id));
  assert.equal(bookings.size, 1, 'the loser released its cells');
  assert.equal(fake.rows.Appointments.length, 1);
});

test('the same request sent twice makes one appointment', async () => {
  const body = request();
  const first = await call('POST', '/appointments', body);
  const second = await call('POST', '/appointments', body);
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.deepEqual(first.body, second.body);
  clock = Date.parse(NINE) - 5 * MINUTE;
  assert.equal((await call('POST', '/appointments', body)).status, 200, 'also when the slot is now too close to book');
  assert.equal((await call('POST', '/appointments', { ...body, start: HALF_PAST })).body.error, 'token_reused');
  assert.equal(fake.rows.Appointments.length, 1);
});

test('the same request twice at once makes one appointment', async () => {
  const body = request();
  holdClaims(1);
  const results = await Promise.all([1, 2, 3].map(() => call('POST', '/appointments', body)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.ok(results.every((r) => r.status < 300 || r.body.error === 'in_progress'));
  assert.equal(fake.rows.Appointments.length, 1);
  assert.equal(fake.rows.SlotClaims.length, 2);
});

for (const [name, matches] of [['appointment', isInsert('Appointments')], ['claim', isClaim], ['confirmation', isConfirm]]) {
  test(`a lost answer to the ${name} does not lose or double the booking`, async () => {
    let sent = 0;
    fake.intercept = async (r) => (matches(r) && ++sent === 1 ? 'drop' : undefined);
    assert.equal((await book()).status, 201);
    assert.ok(sent > 1, 'the SDK sent it again');
    assert.equal(fake.rows.Appointments.length, 1);
    assert.equal(fake.rows.Appointments[0].booking_status, 'confirmed');
    assert.equal(fake.rows.SlotClaims.length, 2);
  });
}

test('a failure half way releases everything', async () => {
  let claims = 0;
  fake.intercept = async (r) => (isClaim(r) && ++claims === 2 ? { status: 500, code: 'INTERNAL_SERVER_ERROR' } : undefined);
  const { status, body } = await book();
  assert.equal(status, 500);
  assert.doesNotMatch(JSON.stringify(body), /INTERNAL_SERVER_ERROR/);
  assert.match(logged.join(), /INTERNAL_SERVER_ERROR/);
  assert.equal(fake.rows.SlotClaims.length, 0);
  assert.equal(fake.rows.Appointments.length, 0);
});

test('a booking that died half way blocks its slot for ten minutes, not for ever', async () => {
  let claims = 0;
  // Everything fails after the first claim, including the cleanup.
  fake.intercept = async (r) => (claims > 0 ? { status: 500, code: 'DOWN' } : void (isClaim(r) && claims++));
  assert.equal((await book()).status, 500);
  fake.intercept = async () => undefined;
  assert.equal(fake.rows.SlotClaims.length, 1);

  clock += 9 * MINUTE;
  assert.equal((await freeTimes())[0], '09:15');
  assert.equal((await book()).body.error, 'slot_taken', 'it could still be running');

  clock += 2 * MINUTE;
  assert.equal((await freeTimes())[0], '09:00');
  holdClaims(2);
  const results = await Promise.all([book(), book()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409], 'two visitors who clear it together still get one booking');
});

test('a claim whose appointment is not there yet is respected', async () => {
  fake.rows.SlotClaims.push({ ROWID: '1', slot_key: NINE, local_day: DAY, booking_id: crypto.randomUUID(), claimed_ms: String(clock) });
  assert.equal((await book()).body.error, 'slot_taken');
  assert.equal(fake.rows.SlotClaims.length, 1);
});

test('a booking that takes too long gives up before others may clear it', async () => {
  fake.intercept = async (r) => { if (isClaim(r)) clock += 2 * MINUTE; };
  assert.equal((await book()).status, 503);
  assert.equal(fake.rows.SlotClaims.length, 0);
  assert.equal(fake.rows.Appointments.length, 0);
});

test('look up and cancel with the private token', async () => {
  const body = request();
  await call('POST', '/appointments', body);
  const found = await call('POST', '/appointments/lookup', { token: body.token });
  assert.equal(found.body.name, "Ana O'Neil");
  assert.equal(found.body.canCancel, true);
  assert.equal((await cancel(body.token)).body.status, 'cancelled');
  assert.equal((await cancel(body.token)).status, 200, 'cancelling twice is fine');
  assert.equal((await freeTimes())[0], '09:00');
  assert.equal((await book()).status, 201);
  assert.equal((await cancel(body.token)).status, 200);
  assert.equal(fake.rows.SlotClaims.length, 2, 'an old link cannot release the new booking');
  assert.equal((await call('POST', '/appointments', body)).body.error, 'token_reused');
});

test('if releasing the slot fails, the cancelled appointment does not block it', async () => {
  const body = request();
  await call('POST', '/appointments', body);
  fake.intercept = async ({ method }) => (method === 'DELETE' ? { status: 500, code: 'DOWN' } : undefined);
  assert.equal((await cancel(body.token)).body.status, 'cancelled');
  fake.intercept = async () => undefined;
  assert.equal(fake.rows.SlotClaims.length, 2);
  assert.equal((await freeTimes())[0], '09:00');
  assert.equal((await book()).status, 201);
});

test('unknown and malformed tokens', async () => {
  await book();
  const unknown = crypto.randomBytes(32).toString('base64url');
  assert.equal((await cancel(unknown)).status, 404);
  assert.equal((await call('POST', '/appointments/lookup', { token: unknown })).status, 404);
  for (const token of [undefined, '', 'abc', `${unknown}x`, { $ne: 1 }, "' OR '1'='1"]) assert.equal((await cancel(token)).status, 400);
});

test('the table does not contain a working token', async () => {
  const body = request();
  await call('POST', '/appointments', body);
  assert.equal(JSON.stringify(fake.rows).includes(body.token), false);
  assert.equal((await cancel(fake.rows.Appointments[0].token_hash)).status, 400);
});

test('an appointment that has started cannot be cancelled', async () => {
  const body = request();
  await call('POST', '/appointments', body);
  clock = Date.parse(NINE);
  assert.equal((await cancel(body.token)).body.error, 'already_started');
  assert.equal(fake.rows.Appointments[0].booking_status, 'confirmed');
});

test('only offered times can be booked', async () => {
  for (const start of [`${DAY}T08:45:00.000Z`, `${DAY}T12:15:00.000Z`, `${DAY}T09:05:00.000Z`, '2027-02-06T10:00:00.000Z', '2027-01-29T09:00:00.000Z', '2028-02-01T09:00:00.000Z']) {
    assert.equal((await book({ start })).body.error, 'not_bookable', start);
  }
  clock = Date.parse(NINE) - 59 * MINUTE;
  assert.equal((await book()).body.error, 'not_bookable', 'less than one hour of notice');
  assert.equal(fake.rows.Appointments.length, 0);
});

test('bad requests', async () => {
  const wrong = [
    { service: 'surgery' }, { service: undefined }, { start: '2027-02-01T09:00:00+00:00' }, { start: 'soon' }, { start: undefined }, { start: 5 },
    { name: ' ' }, { name: 'x'.repeat(101) }, { name: ['a'] }, { contact: 'nobody' }, { contact: '123' }, { contact: '' }, { token: 'short' },
  ];
  for (const change of wrong) assert.equal((await book(change)).status, 400, JSON.stringify(change));
  assert.equal((await book({ contact: '+44 (0)20 7946 0000' })).status, 201);
  assert.equal((await call('POST', '/appointments', '{oops')).status, 400);
  assert.equal((await call('POST', '/appointments', 'null')).status, 400);
  assert.equal((await call('POST', '/appointments', request(), { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await call('POST', '/appointments', request({ name: 'x'.repeat(9000) }))).status, 413);
  assert.equal((await call('GET', '/slots?service=checkup&day=2027-02-30')).status, 400);
  assert.equal((await call('GET', '/slots')).status, 400);
  assert.equal((await call('GET', '/appointments')).status, 404);
});

test('visitor text never reaches a query', async () => {
  await book({ name: "x' OR '1'='1" });
  const queries = fake.log.filter((c) => c.path === '/query').map((c) => c.body.query).join('\n');
  assert.ok(queries.includes('token_hash'));
  assert.doesNotMatch(queries, / OR /);
});

test('nothing is booked when a column was created without Is Unique', async () => {
  for (const [table, column] of [['SlotClaims', 'slot_key'], ['Appointments', 'token_hash']]) {
    const tables = structuredClone(TABLES);
    tables[table][column].unique = false;
    const loose = createFakeCatalyst({ tables });
    await loose.start();
    await stopApi();
    await startApi();
    try {
      assert.equal((await book()).status, 500);
      assert.match(logged.pop(), new RegExp(`${table}\\.${column} must exist and have "Is Unique" ticked`));
      assert.equal(loose.rows.Appointments.length, 0);
    } finally {
      await loose.stop();
      process.env.X_ZOHO_CATALYST_CONSOLE_URL = fake.url;
      await stopApi();
      await startApi();
    }
  }
});

test('every SDK component gets the app of its own request', () => {
  // So calls run with the scope that was chosen.
  const lib = path.join(__dirname, '../functions/booking_api/lib');
  const source = fs.readdirSync(lib).map((file) => fs.readFileSync(path.join(lib, file), 'utf8').replace(/\/\/.*$/gm, '')).join('\n');
  assert.deepEqual([...source.matchAll(/new Datastore\(([^)]*)\)/g)].map((m) => m[1]), ['app']);
  assert.deepEqual([...source.matchAll(/zcAuth\.init\(([^)]*)\)/g)].map((m) => m[1]), ["req, { scope: 'admin' }"]);
});
