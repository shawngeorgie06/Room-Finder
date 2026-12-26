# Threat model

This is a public site with public schedule data and no accounts. What matters is that the schedule stays correct and visitors stay private.

## What we protect

- The schedule, from unwanted changes
- The upload and admin passwords
- The visitor log

## Who we defend against

| Threat | Defence that must stay |
| --- | --- |
| A stranger uploads a schedule or opens admin pages | A password for each. If one is not set, that feature is off |
| Password guessing | Constant-time comparison and a rate limit. The limit is in memory and resets on restart, so use long random passwords |
| A harmful or huge file | Size and shape limits, and every check passes before the old schedule is replaced |
| Private pages stay in a cache | They are `no-store`, and the service worker never saves them |
| Visitor tracking | A random cookie id and a shortened, salted hash of the address. Records last 90 days. Declining, or a browser's privacy signal, is respected |

## Accepted risks

- Anyone can read and copy the schedule. It is public.
- A flood of requests can slow the site. It runs as one process.
- There is no Content-Security-Policy yet, so never insert schedule text as HTML.

## Rules

- Never put a password in a web address. Addresses end up in logs.
- Run one worker only. The schedule and limits live in one process's memory.
- `ARCGIS_API_KEY` is sent to the browser. Use a key limited to this site and to map use.
- Load no fonts or scripts from other sites. Map data is the one exception.
- Ask the owner before collecting anything new about visitors.
