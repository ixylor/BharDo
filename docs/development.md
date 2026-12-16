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
- Run customer CLI tests with fake records in temporary folders, as in `test/unit/customer.test.js`.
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

Each option is a flat `{ "code", "hi", "en" }` record on one compact line. Codes are strings and unique within their parent list. `sectors.json` has a `sectors` list and `businesses` keyed by sector code. The place index holds district lists keyed by route. A district file holds a `tehsils` list and, depending on the route, `blocks`, `townBodies` or `wards` keyed by tehsil code. Rural files also have `villages` keyed by tehsil and then block code. A shared village list uses `{ "ref": "<block code>" }` to point directly to the list under another block in the same tehsil.

Run `node scripts/import-places.js` from the repo root to regenerate the CM-KAMAL place files from the local `places-source.json` download. The importer preserves the order of downloaded arrays, decodes entities and collapses whitespace in the Hindi labels. It adds transliterated English labels with established spellings for districts. The download has 80,343 distinct raw village labels, which become 80,330 after label cleanup. कन्नौज / हसेरन is the one rural tehsil with an empty block list.

`src/data/options.js` owns the file layout. For dependent place lists it reads only the file for the selected route and district. `listOptions(formId, field, parentCodes)` returns an empty array for a missing or empty list. `findOption(formId, field, parentCodes, query)` returns the unique matching record or `undefined`. Callers pass parent codes such as `{ sector: "10" }` or `{ route: "rural", district: "198" }`.

To use a database, replace the bundled reads in `src/data/options.js` with queries keyed by form id, field and parent codes. Keep the same record shape and missing-list behavior so the terminal's cache and live fallback continue to work. The extension uses the saved customer choice and the page's own controls.
