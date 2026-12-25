'use strict';
// npm run race must not call a run good when it is not.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');

const slot = { start: '2027-02-01T09:00:00.000Z', day: '2027-02-01' };
const info = { services: [{ id: 'checkup', minutes: 30 }], firstDay: slot.day, lastDay: slot.day };

// `answer(n)` gives the status for the n-th booking of a round.
async function runRace(answer) {
  let bookings = 0;
  const server = http.createServer((req, res) => {
    const [status, body] = req.url === '/info' ? [200, info]
      : req.url.startsWith('/slots') ? [200, { slots: [slot] }]
        : req.url === '/appointments/cancel' ? [200, {}] : [answer(bookings++ % 10), undefined];
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body || (status === 409 ? { error: 'slot_taken' } : {})));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await new Promise((resolve) => {
      execFile(process.execPath, [path.join(__dirname, '../dev/race.js'), `http://127.0.0.1:${server.address().port}`],
        (err, stdout) => resolve({ code: err ? err.code : 0, stdout }));
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test('race check: one booking per round is fine', async () => {
  const { code, stdout } = await runRace((n) => (n ? 409 : 201));
  assert.equal(code, 0, stdout);
  assert.match(stdout, /1 booked, 9 slot taken, 0 refused by Catalyst/);
});

test('race check: 429 is counted apart from "slot taken"', async () => {
  const { code, stdout } = await runRace((n) => (n === 0 ? 201 : n < 5 ? 429 : 409));
  assert.equal(code, 0, stdout);
  assert.match(stdout, /1 booked, 5 slot taken, 4 refused by Catalyst \(429\)/);
});

test('race check: a round without a real competitor proves nothing', async () => {
  const { code, stdout } = await runRace((n) => (n ? 429 : 201));
  assert.equal(code, 1);
  assert.match(stdout, /NOT PROVEN/);
});

test('race check: two bookings are a problem', async () => {
  const { code, stdout } = await runRace((n) => (n < 2 ? 201 : 409));
  assert.equal(code, 1);
  assert.match(stdout, /PROBLEM: double booking/);
});
