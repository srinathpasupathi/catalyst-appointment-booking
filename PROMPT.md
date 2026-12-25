# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this appointment booking page in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-appointment-booking

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
3. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
4. Show me my Catalyst projects and ask which one to use. Do not pick one yourself.
5. Ask me for the business name, time zone, services with their length, opening hours with breaks, closed days, shortest notice and how far ahead people may book. Put them in functions/booking_api/business.json and run "npm test" again.
6. Walk me through README step 1 in the console: both tables with every column, Is Unique on SlotClaims.slot_key and Appointments.token_hash, and no table permissions for App User. Create these for me only if you have a tool for it, and show me the list first.
7. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
8. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy".
9. Ask me before you run "npm run race" against the deployed address, because it makes and cancels real appointments. Tell me the result.
10. Remind me that the page is open to everyone and has no rate limit, and show me the API Gateway link from the README.

Keep the unique columns, the claim logic and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
