# Developing BharDo

Chrome (MV3) extension that fills staged web forms from a hardcoded workflow plus a JSON record. Read `docs/design.md` before changing behaviour; its "Rules that never bend" are hard requirements.

## Commands

- `npm test`: unit tests (Node's built-in runner)
- `npm run test:e2e`: loads the real extension in Chromium against the imitation form
- `npm run serve`: serves the imitation form at http://localhost:5180

## Conventions

- Plain JavaScript, no build step, no runtime dependencies. `playwright` is the only dev dependency.
- Content scripts are classic scripts sharing `globalThis.BharDo`; background, side panel and data source are ES modules.
- Small files, plain names, short comments that explain why.
- Only fake people in tests and samples. This repo is public.
- Never open or automate the live government site from tests.

## Done means

`npm test` and `npm run test:e2e` pass, and README matches the behaviour.
