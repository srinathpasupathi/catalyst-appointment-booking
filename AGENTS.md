# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Public appointment booking on Catalyst by Zoho. One static page, one Advanced I/O function, two Data Store tables.

## Layout

- `functions/booking_api/business.json`: services, opening hours, time zone
- `functions/booking_api/lib/schedule.js`: time zones and slots, no I/O
- `functions/booking_api/lib/booking.js`: book, cancel, free slots
- `functions/booking_api/lib/store.js`: the only file with Catalyst SDK calls
- `functions/booking_api/lib/app.js`: routes, body parsing, error answers
- `client/`: the page, no build step
- `dev/`: fake Catalyst API, local server and race check, never deployed

## Commands

- `npm run setup`: install the function
- `npm test`: 40 tests
- `npm run dev`: local app on `http://127.0.0.1:3000`
- `npm run race -- URL`: 10 bookings for one slot, then 10 that overlap. It writes to the deployment behind the URL, so ask the user first
- `catalyst deploy`: ask the user first

## Catalyst facts this code relies on

- Use `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, Node 22 or later, stack `node24`. On Node 20 an unpinned install silently gives 0.0.x.
- Do not add `zcatalyst-sdk-node`. It has been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`, and `app` to every component: `new Datastore(app)`. Always pass the app to the service class, so calls run with the scope you chose.
- `executeZCQLQuery` is a method of `Datastore` and returns rows wrapped as `{ TableName: { ... } }`. Numbers come back as text. A query returns at most 300 rows by default.
- Failed calls reject with a plain object `{ statusCode, code, message }`, not an `Error`.
- The SDK repeats a request after a connection error, so an insert can report a duplicate of itself. `booking_id` is the owner token: read the row back and compare.
- Catalyst can answer 429 before the function runs, when many requests arrive at once. Clients should try again.
- An Advanced I/O function is at `/server/booking_api/...`, without `/execute`.
- ZCQL has no bind parameters here. Only values that pass `literal()` in `store.js` may go into a query.

## Do not change

- `SlotClaims.slot_key` and `Appointments.token_hash` must stay unique.
- Claims are inserted one by one, before the appointment is confirmed. Do not replace them with a check for free slots.
- `GIVE_UP_AFTER` must stay far below `ABANDONED_AFTER`. A young claim must never be cleared.
- Slots are counted in UTC. Do not add minutes to local clock times.
- Store only the hash of the token, and never put the token in a URL path or query.
- No route may return names or contact details without the token.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
