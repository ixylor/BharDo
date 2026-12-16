# BharDo design

BharDo ("fill it in") is a Chrome extension that fills long, staged web forms. Two inputs drive it:

- a **workflow**: hardcoded per form; says which fields exist, how to find them, and in what order to fill them
- a **record**: one customer's details, from JSON today and from a database or app later. The format is form-independent: see `docs/customer-format.md`

First form: UP Government CM-KAMAL application, `https://cmkamal.up.gov.in/Apply/Aavedan.aspx`.

## Rules that never bend

1. **The operator does the human steps.** BharDo never ticks consent or declaration boxes, never types an OTP or captcha, never reads captcha text, and never presses send-OTP, verify, save-draft, reset or submit. It stops, says what is needed, and waits. The engine has no "click a button" action, and refuses to fill fields whose id or name contains `captcha` or `otp`.
2. **Real data stays out of git and off the network.** Everything in `data/` except `data/samples/` is gitignored. The extension reads its own files. The terminal script can also read the public CM-KAMAL address lists, using a fresh session and sending only public form state and address selection codes. It sends no customer details. Values are never logged.
3. **Never guess.** If a field or option is missing, ambiguous, or does not keep its value, stop on that step and say which one.

## How it works

```
side panel  --start/continue/stop-->  background  --run step N-->  content script
    ^                                (owns run state,                 |
    |                                 storage.session)                |
    +--------- storage.onChanged ----------+<------ progress ---------+
```

- **Side panel** (not a popup: popups close as soon as the operator clicks the page). Pick a record, Start, watch steps, Continue after a human step, Stop.
- **Background** owns one run per tab in `chrome.storage.session`: `{ workflowId, record, stepIndex, status, message, steps, choices, runToken }`. `storage.session` is memory-only, so personal data is gone when the browser closes. The service worker may be killed at any time, so nothing important lives in its variables.
- **Content script** executes steps. On load it asks the background whether this tab has an unfinished run, and carries on from `stepIndex`. That is what makes it survive full-page reloads (pressing "send OTP" reloads the page).
- Steps are **idempotent**: a field that already holds the right value is left alone. A step interrupted by a reload is simply run again.

### Data source

`src/data/source.js` exports `listRecords()` and `getRecord(id)`, both async. Today they read `data/customer/*.json`, one file per customer, falling back to `data/samples/*.json` (clearly labelled as samples) when there are none. The side panel lists the folder with `chrome.runtime.getPackageDirectoryEntry` (foreground pages only) and reads each file fresh, so a new or edited customer appears without reloading the extension. One broken file must not hide the others: list it with its error. Moving to a DB or app means rewriting this one file.

`src/data/derive.js` is pure: it takes a record and returns it with `derived` added. Workflows may read stored facts and derived values alike. Each derived value declares which facts it needs so the customer script can ask for them.

Picked options have Hindi and English labels. Each form can keep its own option codes under `forms.<id>.codes`. The extension verifies a code against the stored Hindi label, then tries the Hindi text on its own. For plain English text it accepts a unique exact match of the normalised transliteration.

### Workflow steps

Form metadata and workflow steps live under `src/workflows/<form-id>/`. The registry in `src/workflows/index.js` supplies the workflow for each page and run. See [form folders](development.md#form-folders) for the option layout and database boundary.

| type | does |
|---|---|
| `text` | sets a text/tel/password field |
| `radio` | picks the radio whose selector is mapped from the data value |
| `select` | waits for options to load, picks by value or visible text |
| `human` | pauses with instructions; resumes on Continue, or by itself when `doneWhen` becomes true |

A step takes its data from `value` or from `choice` (a fact that documents may disagree on; see `docs/customer-format.md`).

Common properties: `id`, `label`, `section`, `target` (list of selectors, tried in order), `value` (path in the record, e.g. `address.current.district`), `when` (run only if a record path equals a value), `optional` (skip if the record has no value or, after a short wait, the field is absent).

## Tracking and failure recovery

The site is slow and fails often. Failure is a normal state, not an exception.

**Every step is tracked** in the run: `steps[id] = { status, attempts, startedAt, finishedAt, errorCode, message }`, with status `pending | running | waiting | done | skipped | failed`. Progress is saved to the background before and after each step.

**Run status**: `running | waiting-human | failed | server-error | form-reset | stopped | finished`. Every state other than `running` and `finished` tells the operator what happened and what to press.

**History** in `chrome.storage.local`, newest 200 runs: record id, workflow id, run status, per-step status, attempts, error codes, times. **No names, numbers or field values.** The record picker shows the last outcome for each record ("Stopped at Tehsil, 15:40").

**Error codes**: `FIELD_NOT_FOUND`, `FIELD_DISABLED`, `OPTION_NOT_FOUND`, `OPTION_AMBIGUOUS`, `OPTIONS_NOT_LOADED`, `VALUE_NOT_KEPT`, `BAD_DATA`, `SERVER_ERROR`, `NETWORK_ERROR`, `FORM_RESET`.

**Automatic retry** is for temporary problems only (`FIELD_NOT_FOUND`, `FIELD_DISABLED`, `OPTIONS_NOT_LOADED`, `VALUE_NOT_KEPT`): at most 3 attempts with growing waits. When a dependent select's options never arrive, the retry re-fires the parent select's `change` (step property `dependsOn`). Data problems (`OPTION_NOT_FOUND`, `OPTION_AMBIGUOUS`) are not retried, since that cannot help: the run waits for the operator. All record values a workflow needs are checked before the first field is touched.

**Server failures** are seen by the background through non-blocking `webRequest` listeners, limited to the workflow's host: status 429 or >= 500 on `main_frame` or `xmlhttprequest`, and `onErrorOccurred` (ignoring `net::ERR_ABORTED`, which ordinary navigation causes).

- A background POST to the form path failed: give the page about 15 seconds to resubmit in full. The deadline is saved with the run so the tab or panel can check it after a service worker restart. If the page does not reload, show `server-error` with progress kept.
- Whole page failed: status `server-error`, progress kept. **Never reload or resubmit automatically**: it could repeat an OTP request or a submission. The operator reopens the form, and the panel offers the choices below.

**After any page load during a run**, check for completed, non-password fields that are present and have gone blank, including a select that has returned to its placeholder. If that happens, show `form-reset` and wait for the operator. Nonempty masked or reformatted values are expected after verification.

**Operator choices** when not running: **Retry this step**, **Skip this step** (after filling it by hand), **Start again from step 1** (same record), **Stop**.

Only one runner may act per tab. Each run has a `runToken` that changes on start, retry, skip, restart and stop; a content script whose token is stale stops, and the background ignores its messages.

### When BharDo does not know what to fill, it waits

Not knowing is a pause, not a failure, and never a guess. Run status is `waiting-human`; the page scrolls to the field and outlines it, and the panel names it and says why.

| situation | what happens |
|---|---|
| Captcha, OTP, consent, declaration, verify, submit | always waits (rule 1) |
| The customer file has no value for a needed field | the panel lists missing details before Start, and the run may start anyway; it waits when it reaches each one |
| `OPTION_NOT_FOUND` or `OPTION_AMBIGUOUS` | waits for the operator to pick from the form's own list |
| `FIELD_NOT_FOUND`, `FIELD_DISABLED`, `OPTIONS_NOT_LOADED`, `VALUE_NOT_KEPT` after all retries | waits, with Retry as well as Continue |
| The form shows a field the workflow does not know | at each human pause and before the final one, lists visible, enabled, empty fields not covered by the workflow (leaving out search boxes inside dropdown widgets), so a changed form is noticed |

While waiting for a field the workflow knows, BharDo watches it and continues once it has held a value for about 2 seconds and is no longer focused. Continue always works too. There is no time limit. A value typed by hand is never overwritten, and is not saved to the customer file or shown in history; the step is recorded as `done` with `byHand: true`.

A value that is present but malformed (`BAD_DATA`, such as an 11-digit Aadhaar) still stops before filling starts, because the file needs correcting. This section replaces the earlier statements that option problems and missing data fail the run.

## CM-KAMAL: facts from the live page

ASP.NET WebForms, inspected 16 Dec 2026. Ids are prefixed `MainContent_`, except `txtEpic` and `rblEpicAvailable_*`.

- Address and sector selects live in UpdatePanels. A `change` event on the native `<select>` triggers `__doPostBack` through a page listener; the server then **replaces the DOM nodes** and fills the next select. Re-query elements after every wait; never hold references.
- Choosing urban or switching urban type also replaces the district options.
- The native select is hidden behind a custom widget (`.sd-wrap > select + button.sd-trigger`). The widget's button text is not refreshed by a plain `change` event, but the native value is what gets submitted. Set the native select, dispatch `input` and `change`, and if the trigger's text is stale set it to the chosen option's text.
- Because the select is hidden by the widget, "is it usable" means present and not disabled, not "visible".
- If an async postback fails, the page falls back to a full form submit, so a reload can occur mid-step.
- Password fields come back empty after a reload. Completed steps are not re-run, so this is harmless.
- `#rblEpicAvailable_2` ("neither available") shows an alert and leaves the page. Never choose it.
- Steps 3 and 4 stay disabled until the voter declaration is ticked (or immediately, for the Form-6 route).
- Ticking declarations must come before the name field, or the page shows an error.
- Mobile numbers must match `^[6-9]\d{9}$` and be entered twice.
- Maximum lengths: Aadhaar 12, EPIC 17, Form-6 number 24.

### Order

1. Aadhaar: fill `txtAadhaar`. **Human:** applicant's consent, send OTP, enter OTP. Continue button.
2. Voter: pick `rblEpicAvailable_0` (epic) or `_1` (form6) from `derived.voterIdType`. If neither number is known, wait for the operator to choose and fill it.
   - epic: fill `#txtEpic`. **Human:** verify. Done when `[id$=txtEpicBoothNo]` or `[id$=chkEpicSelfDecl]` or `[id$=chkEpicAsstDecl]` exists. Fill `[id$=txtEpicBoothNo]`, `[id$=txtEpicVoterSerialNo]` (optional). **Human:** check voter details, tick the declaration. Done when `MainContent_ddlDistrict` is enabled.
   - form6: fill `txtEpicApprovalNo`. **Human:** finish whatever the pop-up asks. Continue button.
3. Address: area `rbRural` / `rbUrban`.
   - rural: `ddlDistrict` → `ddlTehsil` → `ddlBlock` → `ddlVillage`.
   - urban: choose the type first. For a town, use `ddlDistrict` → `ddlTehsil` → `ddlBlock` (town body). For a city corporation, use `ddlDistrict` → `ddlTehsil` → `ddlVillage` (ward).
   - Marital status: `rbMarried`, `rbUnmarried`, `rbtalakshuda` (divorced), `rbVidhwa` (widowed).
   - Category: `RadioButton1` general, `RadioButton3` obc, `RadioButton4` sc, `RadioButton5` st, `RadioButton2` ews.
   - Work: `ddlSector` → `ddlVyavsay`.
4. **Human:** applicant reads and ticks the 8 declarations. If the Aadhaar and voter names differ, the instruction points this out, because declaration 7 is about exactly that. Done when all of `chkD1 chkD2 chkD3 chkD4 CheckBox1 chkD6 chkD5 CheckBox2` are checked.
5. Fill `txtConfirmName` (`choice: "name"`, `prefer: "aadhaar"`), `txtConfirmMobile` and `txtConfirmMobileReenter` (`derived.aadhaarMobile`), and optional `txtAltMobile`, `txtAltMobileReenter` (`contact.alternateMobile`).
6. **Human:** type the captcha, review everything and submit. At **Review and submit**, BharDo scrolls to the captcha and outlines it. It offers focus once for the pause and leaves focus with the operator if they are already in an editable field. Choose Finish in the panel when done.

The assisted page (`?mode=anya`) adds a helper-Aadhaar section before step 1. When `#MainContent_txtAsstAadhaar` is present, pause first for the operator to complete it; the operator's own Aadhaar is never stored in records. Applicant fields may be disabled until then.

### Public option lists

CM-KAMAL ships sectors, businesses and place lists for all three address routes. The terminal checks the form folder, then the saved live list, then the public form. An empty list counts as missing. If those sources supply no choices, the terminal offers a temporary typed answer. `--refresh` bypasses bundled lists and the disk cache during the interview. `--check` works offline.

The live provider keeps one request in flight, at least 300 ms between request starts, a timeout and one retry. It sends the public session cookie and refreshed WebForms state, the event target and argument, the public voter-route marker, and the selections already validated against that response. It leaves disabled selects out. Live results go to `data/cache/` and are usable for 30 days. The extension matches the customer's saved choice against the options on the operator's form.

## Not verified against the live site

The boxes shown after Aadhaar OTP, the voter detail fields, and the Form-6 pop-up still need verification with an applicant. Automated tests exercise the locally reproduced address routes and postbacks.

## Sources

React/native setter and event notes: facebook/react issue 10135. Side panel and storage.session: developer.chrome.com extension API reference.
