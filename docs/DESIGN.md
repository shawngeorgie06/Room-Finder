# Design principles

The look is **campus signage**: warm paper, ink, one red for "now", and a colour for each building. Colours, type and spacing live in [`frontend/src/app.css`](../frontend/src/app.css). Use its variables, not new values. Where an older spec under `docs/superpowers` differs, the code wins.

## Look

- Overpass for text and Overpass Mono for times and room numbers.
- Red means "now" and is not decoration. The main button is blue.
- Status colours always come with words: free, free soon, busy.
- Follow the system's light or dark setting.

## Layout

- Phone first: a tab bar and bottom sheets. Wide screens use a sidebar.
- The answer comes before filters and explanation.
- The map has no built-in labels. Building pills carry the names and must not overlap or make the page scroll sideways.
- Going back returns to the same view.

## Checking

- Look at 320, 390 and 1280 pixels wide, in light and dark.
- Check loading, no results, offline, server error, and a failed map.
- Everything works by keyboard, and dialogs return focus when closed.
