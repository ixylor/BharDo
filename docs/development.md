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

## Form folders

```text
src/workflows/
  index.js
  <form-id>/
    workflow.js
    form.json
    options/
      sectors.json
      places/index.json
      places/<route>/<district>.json
```

`form.json` holds the id, label, address and date the form facts were checked. `workflow.js` registers steps, selectors and human pauses and can run as a classic content script. Register the form id and import its workflow in `index.js`. Add the host and content-script entry to the manifest for browser use. CM-KAMAL also keeps its live option provider in its form folder.

Each option is a flat `{ "code", "hi", "en" }` record on one compact line. Codes are strings and unique within their parent list. `sectors.json` has a `sectors` list and `businesses` keyed by sector code. The place index will hold district lists keyed by route, with each district file holding tehsils and lists keyed by parent codes. The CM-KAMAL sector and business catalog contains 529 options and is 69,618 bytes as stored in Git. Place files are pending.

`src/data/options.js` owns the file layout. `listOptions(formId, field, parentCodes)` returns an empty array for a missing or empty list. `findOption(formId, field, parentCodes, query)` returns the unique matching record or `undefined`. Callers pass parent codes such as `{ sector: "10" }` or `{ route: "rural", district: "198" }`.

To use a database, replace the bundled reads in `src/data/options.js` with queries keyed by form id, field and parent codes. Keep the same record shape and missing-list behavior so the terminal's cache and live fallback continue to work. The extension uses the saved customer choice and the page's own controls.
