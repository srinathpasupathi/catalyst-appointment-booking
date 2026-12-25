# Appointment booking on Catalyst by Zoho

A public booking page on Catalyst by Zoho for a small clinic or salon: visitors pick a service and a free time, book it, and cancel with a private link.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

- Two people cannot book the same time, also when the services have different lengths.
- Opening hours are in the time zone of the business and stay right when the clocks change.
- Pressing Book twice, or losing the connection, does not make a second appointment.
- Visitors need no account. A private link is the only key to an appointment.

```
browser (client/)                       Catalyst web client hosting
   |  fetch /server/booking_api/...
   v
booking_api (functions/)                Advanced I/O function, Node 24
   |  business.json: services, opening hours, time zone
   v
Appointments, SlotClaims                Data Store tables
```

## Status

- **Run live** on 25 December 2026 in the Development environment (India data centre): booking, cancelling, wrong tokens, past times, both clock changes of 2027, leftover claims, and simultaneous bookings. In 19 rounds of 10 visitors for one slot, one booking was saved each time. In 16 rounds with overlapping services of different lengths, also one each time. The stored rows matched. The page was used at phone width. Details are in [RESULTS.md](RESULTS.md).
- **Tested locally only:** lost answers, failures half way and slow requests. The 40 automated tests run the real function and the real `@zcatalyst` packages against a small fake of the Catalyst API (`dev/fake-catalyst.js`).
- **Not tested:** the Production environment, other data centres, more than 14 bookings at once, throttling in the API Gateway.

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` serves the page on `http://127.0.0.1:3000` with data in memory.

## Set it up yourself

### 1. Tables

Create two tables in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

`Appointments`

| Column | Type | Settings |
|---|---|---|
| `booking_id` | VarChar, 36 | |
| `token_hash` | VarChar, 64 | **Is Unique**, mandatory |
| `service_id` | VarChar, 40 | |
| `duration_minutes` | Int | |
| `start_utc` | VarChar, 30 | UTC, ISO 8601 |
| `local_day` | VarChar, 10 | day at the business |
| `customer_name` | VarChar, 100 | |
| `customer_contact` | VarChar, 120 | |
| `booking_status` | VarChar, 20 | `pending`, `confirmed` or `cancelled` |
| `created_ms` | BigInt | |

`SlotClaims`

| Column | Type | Settings |
|---|---|---|
| `slot_key` | VarChar, 30 | **Is Unique**, mandatory |
| `local_day` | VarChar, 10 | |
| `booking_id` | VarChar, 36 | |
| `claimed_ms` | BigInt | |

For both tables, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role. The names and contact details of your visitors are in there.

### 2. Your business

Edit `functions/booking_api/business.json`.

- `timeZone` is an IANA name such as `Europe/London` or `Asia/Kolkata`.
- `hours` are clock times at the business. Leave a gap for the lunch break. `24:00` is midnight at the end of the day.
- All times and service lengths are in steps of 15 minutes.
- `closedDates` are days without appointments.

The function refuses to start if something in this file is wrong, and `npm test` reads the file too.

Decide on opening hours before you go live. Changing them later does not move or cancel appointments that exist.

### 3. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy
```

`init` may reformat `catalyst.json`. The content must stay the same. The deploy prints the address of the page, which ends in `/app/index.html`. A first deploy can show a 404 there for a few seconds.

A project has one web client, and it keeps its first name. If yours already has one, this deploy replaces that page. If the deploy then stops with "Cannot have different name than ...", put the name from the message in `client/client-package.json`.

### 4. Check it

```bash
npm run race -- https://YOUR_APP_DOMAIN/server/booking_api
```

Ten visitors try to book one slot at once. Then ten visitors want services of different lengths that overlap. It prints `OK: no double booking` if that held, and cancels the appointments it made.

Catalyst can refuse a request with 429 before it reaches the function when many run at once. The check counts those apart from "slot taken", because they took no part in the race. If too few requests got through, it prints `NOT PROVEN`: run it again.

You see your appointments in the `Appointments` table in the console. There is no staff page.

## API

All paths start with `/server/booking_api`. No route needs a sign-in. The token is a password for one appointment.

```bash
API=http://127.0.0.1:3000/server/booking_api
TOKEN=$(node -p 'crypto.randomBytes(32).toString("base64url")')
DAY=2027-02-01

curl $API/info
curl "$API/slots?service=checkup&day=$DAY"

curl -H 'Content-Type: application/json' $API/appointments \
  -d "{\"service\":\"checkup\",\"start\":\"${DAY}T10:00:00.000Z\",\"name\":\"Ana Example\",\"contact\":\"ana@example.com\",\"token\":\"$TOKEN\"}"

curl -H 'Content-Type: application/json' $API/appointments/lookup -d "{\"token\":\"$TOKEN\"}"
curl -H 'Content-Type: application/json' $API/appointments/cancel -d "{\"token\":\"$TOKEN\"}"
```

`DAY` must be an open day no more than `maxDaysAhead` days from now. Take `start` from the slot list.

| Route | Result |
|---|---|
| `GET /info` | services, time zone, first and last day |
| `GET /slots?service=ID&day=YYYY-MM-DD` | free start times |
| `POST /appointments` | 201, or 200 if this token already made this booking, or 409 if the time is gone |
| `POST /appointments/lookup` | the appointment, or 404 |
| `POST /appointments/cancel` | the cancelled appointment, or 404 |

## How double booking is stopped

"Look if the slot is free, then save" lets two people through at once. The public docs and the SDK show no transactions for Data Store. What it does have is unique columns.

The day is cut into cells of 15 minutes. To book 09:00 to 10:00, the function inserts four rows into `SlotClaims`, one for each cell, and `slot_key` is unique. Any two overlapping appointments need a common cell, and only one of them can insert it. The other booking removes the cells it already had and the visitor is asked to choose again.

What backs this up, and what does not:

- The docs say a unique column will [eliminate duplicate values](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). They do not describe inserts at the same instant.
- Measured on 25 December 2026 in the Development environment: of 20 overlapping inserts with the same value, one succeeded in each of 3 runs, and the others failed with `DUPLICATE_VALUE`. That is an observation, not a guarantee. `npm run race` checks it in your own project.
- Nothing ties the several inserts of one booking together. If the function dies half way, its cells stay behind. They block that time for ten minutes and are then ignored and cleared.
- If two visitors want overlapping times at the same moment, it is possible that both are refused. The time is still free, so the next try works.
- Someone who edits the tables in the console can still create a conflict.

## Daylight saving

Only the opening and closing times are converted from local time to UTC. The slots in between are counted in UTC, and everything is stored in UTC. So a skipped hour is never offered, a repeated hour gives two different slots (the page then shows the UTC offset), and a one-hour appointment always lasts one hour. An opening time that does not exist on that day moves forward with the clock.

The page always shows the time at the business and names the time zone, because a visitor may be somewhere else.

## Things that can catch you out

- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` without a version quietly installs 0.0.4. The versions here are pinned; keep them pinned.
- **A forgotten Is Unique.** The function checks both columns before its first booking and refuses to save anything if one is not unique. The reason is in the function log.
- **This is an open endpoint.** There is no sign-in, no CAPTCHA and no limit per visitor, so someone could fill your calendar with a script. Look at throttling in the [API Gateway](https://docs.catalyst.zoho.com/en/cloud-scale/help/api-gateway/key-concepts/) before you publish the page.
- **Busy moments.** A visitor can get a 429 from Catalyst before the function runs. The page asks them to try again, and trying again is safe.
- **No emails or reminders.** The visitor sees the private link once. If they lose it, you have to cancel for them.
- **Cancelling by hand.** Set `booking_status` to `cancelled` in the console. The cells are then ignored and cleared when someone books that time.
- **One calendar.** Two people working side by side need the staff member in `slot_key`, for example `ana|2027-02-01T09:00:00.000Z`, and in the queries for free slots.
- **`new Datastore(app)`, always with the app.** Always pass the app to the service class, so calls run with the scope you chose. A test checks it.
- **Old data stays.** Nothing deletes past appointments. Decide how long you may keep names and contact details.

## When not to use this

If you need payments, staff calendars, reminders or calendar sync, use a finished booking product such as [Zoho Bookings](https://www.zoho.com/bookings/). Do not ask for medical details with this form. Use this when you want a small booking page you can change, or a pattern for claiming something only once.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail
- [catalyst-feedback-board](https://github.com/srinathpasupathi/catalyst-feedback-board): collect ideas and votes from visitors
- [catalyst-helpdesk](https://github.com/srinathpasupathi/catalyst-helpdesk): tickets, replies and internal notes
- [catalyst-leave-requests](https://github.com/srinathpasupathi/catalyst-leave-requests): let people ask for days off and keep every balance right

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
