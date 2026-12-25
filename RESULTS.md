# Test results

What happened when this app ran on a live Catalyst project. All visitors and appointments were made up.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development, shared with other tests |
| Data centre | India (`.in`) |
| Function | Advanced I/O, stack `node24`, 256 MB |
| Tables | Created as in the README, no permissions for `App User` |

These are observations from one morning, not guarantees.

## Many visitors at once

```text
$ npm run race -- https://YOUR_APP_DOMAIN/server/booking_api
10 visitors, one slot: 1 booked, 6 slot taken, 3 refused by Catalyst (429), 0 other
10 visitors, 5 overlapping choices: 1 booked, 7 slot taken, 2 refused by Catalyst (429), 0 other
OK: no double booking
```

| Test | Rounds | Result |
|---|---|---|
| 10 visitors, one slot | 19 | 1 booked in every round |
| 10 visitors, services of different lengths that overlap | 16 | 1 booked in every round |
| 14 visitors, random services and times | 8 | 39 booked in total, no two overlap |
| One visitor cancels while 10 others try to book that time | 8 | 1 of the 10 booked in every round |
| 4 requests with the same token | 1 | 1 booked, 3 told that it is still being saved |

**Stored rows after the random rounds:** 39 confirmed appointments with 840 minutes in total. That needs 56 cells of 15 minutes. `SlotClaims` had 57 rows: those 56, and one that was put there by hand for another test.

**After the cancel test, with everything cancelled:** 95 cancelled appointments, none pending, none confirmed. Only the row that was put there by hand was left in `SlotClaims`.

**Requests refused with 429:** Catalyst refused some requests before they reached the function, up to 9 of 10 in one round. Those took no part in the race, so not every round had ten real competitors. Other tests used the same project at that time.

## One visitor

| Test | Result |
|---|---|
| Book | 201 |
| Same request again | 200, same appointment |
| Same token, other details | 409 `token_reused` |
| A time that overlaps a booked one | 409 `slot_taken` |
| The slot right after it | 201 |
| Cancel with an unknown token | 404, the appointment stays |
| Cancel with a malformed or missing token | 400, the appointment stays |
| Cancel three times at once, then again | 200 each time |
| Past times, and a time that is too soon | 409 `not_bookable` |
| Lunch break, a time between slots, closed day, too far ahead | 409 `not_bookable` |
| Bad date, name, contact, service or JSON | 400 |
| Plain text body | 415 |
| Body that is too large | 413 |
| Reading either table directly without a login | 401 |

## Clock changes

For this test only, `business.json` opened Sundays from 00:00 to 04:00 in London, with 400 days ahead.

| Day | Slots offered | |
|---|---|---|
| 28 March 2027 | 12 | 01:00 to 01:45 do not exist and are not offered |
| 31 October 2027 | 20 | 01:00 to 01:45 come twice, with `+01:00` and `+00:00` |

A 60-minute appointment at 00:45 on 28 March blocked the time up to 02:45 on the clock, which is one real hour. On 31 October, both appointments at 01:30 could be booked, one for each offset.

## Leftover claims

Two rows were put into `SlotClaims` by hand, both without an appointment.

| Row | Result |
|---|---|
| Older than ten minutes | The time was offered. Four visitors tried it at once and one got it |
| Young | The time was not offered, and booking it gave 409 `slot_taken` |

## The page

Used at 375 pixels wide on the live address: choose a time, book, open the private link, cancel. No sideways scrolling and no errors in the console.

## Local tests

```text
$ npm test
tests 40
pass 40
fail 0
```

With the check for an existing claim removed on purpose, 4 of these tests failed.

## Not tested live

- A lost answer between the function and Data Store, or a function that dies half way
- More than 14 bookings at once
- The Production environment, paid plans and other data centres
- Throttling in the API Gateway
