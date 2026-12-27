# Product principles

A student between classes wants an empty room near them, now. Room Finder answers that in seconds, with no account.

## Principles

1. **Say only what the schedule shows.** "No class scheduled" is not "open" or "allowed". Rooms can be locked, booked or in use.
2. **Never guess a missing fact.** Leave out a capacity that is not known, and never fill in a likely one.
3. **Answer at once when it is safe, then confirm.** The page answers from its own copy of the schedule only when a person changes something on screen, the last answer checked with the server is recent and has the same schedule version, the phone is online, and the time is certain. Refreshes and retries always wait for the server. If the two differ, the server wins and that copy is not used again.
4. **Be honest offline.** Show the last known answer and say that it is the last known. If there is none, say so.
5. **Campus time is Eastern time,** whatever the phone's clock is set to.
6. **A bad import changes nothing.** The old schedule stays until a new one passes every check.
7. **The browser and server agree.** `static/engine.js` copies the server's availability rules. Change both together; the parity tests check them.

## Not goals

Booking rooms, accounts, showing who is in a room, or promising access.

## Speed targets

| What | Target | How to check |
| --- | --- | --- |
| Pull request checks | 90% of passing runs under 5 minutes | GitHub Actions run times |

There is no measured target yet for the first answer on a phone. Measure on the live site before setting one, and count a first visit after the server has been idle separately.
