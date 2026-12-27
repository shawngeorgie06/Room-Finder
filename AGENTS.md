# NJIT Room Finder

A public website that finds NJIT classrooms with no class scheduled.

Read before changing:

- availability, schedule data, or what the site promises: [docs/PRODUCT.md](docs/PRODUCT.md)
- anything on screen: [docs/DESIGN.md](docs/DESIGN.md)
- uploads, admin pages, visitor data, caching or headers: [docs/SECURITY.md](docs/SECURITY.md)

These say what must stay true. If one disagrees with the code, find out which is wrong and fix it in the same change.

- Test commands are in the [README](README.md#tests).
- `static/app` is a committed build. After changing `frontend/`, run `npm run build` and commit the result. After changing any other cached file, follow [the release steps](README.md#release-steps-offline-cache), or visitors keep the old version.
- Merging to `master` deploys the site on Render.
