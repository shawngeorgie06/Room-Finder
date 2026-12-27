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
| Password guessing | The passwords themselves, compared in constant time. Whoever runs the site must choose two different random ones of at least 32 printable ASCII characters. The app does not check their length or that they differ, and checks the characters only for the upload password. The built-in limit does not stop guessing, because a correct password still works after it is reached. Block floods at the host or proxy |
| Someone on the network reads a password | HTTPS only. Set `FORCE_HTTPS`, but it only redirects: a password sent to an `http://` address has already crossed the network, so always start from `https://`. Set `TRUSTED_PROXY_HOPS` to match the real proxy, because it also decides which address the limit and visitor log see |
| A harmful or huge file | Size and shape limits, and every check passes before the old schedule is replaced |
| Private pages stay in a cache | They are `no-store`, and the service worker saves only a fixed list of routes. Those routes must stay the same for every visitor, because the worker cannot tell when a reply is personal |
| Visitor tracking | Little is kept, and visitors can decline. See below |

## Visitor log

Each home page visit stores the time, a random id from a one-year cookie, a shortened salted hash of the address, the browser's user agent, and the referring page without its query. This is pseudonymous, not anonymous.

- Logging starts on the first visit, unless the browser sends the `Sec-GPC` privacy signal.
- Declining removes the id cookie and stops logging in that browser for one year, or until its cookies are cleared. Rows already stored stay until they expire.
- Rows older than 90 days are deleted at the next recorded visit or when the report is opened, not on a timer.
- Set `VISITOR_LOG_SALT` to its own random value. Without it the admin password is used, or a public default if that is missing too.

## Accepted risks

- Anyone can read and copy the schedule. It is public.
- A flood of requests can slow the site. It runs as one process.
- There is no Content-Security-Policy yet, so never insert schedule text as HTML.

## Rules

- Never put a password in a web address. Addresses end up in logs.
- Run one worker only. The schedule and limits live in one process's memory.
- `ARCGIS_API_KEY` is sent to the browser. Use a key limited to this site and to map use.
- Load no fonts or scripts from other sites. Map data is one exception, and the map service sees the visitor's address. The bookmarklet setup page still loads Google Fonts; do not copy that.
- Ask the owner before collecting anything new about visitors.
