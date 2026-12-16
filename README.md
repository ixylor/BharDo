# BharDo

BharDo 0.1 fills the CM-KAMAL application from a local JSON record. The applicant and operator handle Aadhaar and voter verification, consent, declarations, captcha and submission.

## Install

Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select this folder. Open the application and click the BharDo toolbar icon to open the side panel. The extension runs directly from this folder.

## Add a customer

Run `npm run customer` to choose a customer and then a form, even when only one form is available. Each form shows how many details that customer still needs. The interview reuses saved facts and shows progress in workflow order. Search large option lists by typing a few letters, or press Enter to browse. The script saves each answer as you go. Use `--hindi` to see both labels.

```sh
npm run customer -- 1
npm run customer -- 1 --form cm-kamal
npm run customer -- 1 --edit
npm run customer -- --check
```

You can also create `data/customer/1.json` by hand. The supplied samples appear when the customer folder has no JSON files. Here is a minimal urban Form-6 record for the imitation form. [Customer format](docs/customer-format.md)

```json
{
  "name": {"firstName": "Tara", "lastName": "Example"},
  "documents": {
    "aadhaar": {"number": "000000000003", "mobile": "6000000003"},
    "voter": {"form6Number": "TEST0003"}
  },
  "address": {"current": {"area": "urban", "urbanType": "town",
    "district": {"hi": "आगरा", "en": "Agra"},
    "tehsil": {"hi": "नमूना तहसील", "en": "Demo Tehsil"},
    "city": {"hi": "नगर पंचायत देवगाँव", "en": "Devgaon Town Council"}}},
  "maritalStatus": "unmarried",
  "category": "general",
  "forms": {"cm-kamal": {"sector": {"hi": "सेवा एवं तकनीकी क्षेत्र", "en": "Services and technical trades"},
    "business": {"hi": "अन्य", "en": "Other"}}}
}
```

Use **Refresh** in the side panel to pick up new or edited records. Customer files are gitignored. CM-KAMAL ships sectors, businesses and place lists for rural areas, towns and city corporations. The terminal script tries the bundled list, a saved public list from the last 30 days, then the live form. If all three are missing or empty, it offers a temporary typed answer. Use `npm run customer -- --refresh` to bypass both stored sources. The script sends no customer details. The extension uses the saved choice and the options on the page. The run is kept in browser session storage, and local history keeps the last 200 runs with step outcomes and document choice sources.

## Use and recover

1. Pick a record. Resolve any document choices and correct malformed values before selecting **Start**. You can start with missing details.
2. Follow the panel instructions at each pause. For an outlined field, enter a value on the form and move focus away. BharDo resumes once the value has held for about two seconds. You can also select **Continue**. The panel lists unexpected empty fields for you to review.
3. At **Review and submit**, BharDo scrolls to and outlines the captcha box. It puts the cursor there once if you are outside an editable field. Enter the captcha, review the application and submit it yourself. Select **Finish** when done.

| State | What to do |
| --- | --- |
| Your turn | Fill the field or do the operator step shown in the panel. Use **Retry this step** when offered if the page is ready again. A value entered on the form stays with that run. |
| Needs attention | Correct the customer file, refresh the records and start a new run. |
| Server error | Reopen the form in the same tab. Review which fields remain, then retry the step or select **Start again from step 1**. |
| Form reset | The page lost a completed field after reloading. Select **Start again from step 1** to refill from the selected record, or restore the missing fields yourself before resuming. |
| Stopped | Select **Start again from step 1** to reuse the same record and choices, or select a record and start a new run. |

## Develop

Run `npm test` for unit tests and `npm run test:e2e` for the extension in Playwright Chromium. `npm run serve` serves the imitation form at `http://localhost:5180/Apply/Aavedan.aspx`. Try `?sid=example&failure=once`, or use `persistent`, `options` or `lost` with a fresh session id.

Each form lives in `src/workflows/<form-id>/` with its metadata in `form.json`, steps and human pauses in `workflow.js`, and option data under `options/`. To add a form, use `src/workflows/cm-kamal/` as a template and register it in `src/workflows/index.js`. To run it in the browser, add its host permission and content-script entry to the manifest and cover its flow with a local fixture. [Form folders and option storage](docs/development.md)

To move option lists to a database, replace the bundled lookups inside `src/data/options.js` while keeping its async API. To switch the customer record source, replace `listRecords()` and `getRecord(id)` in `src/data/source.js`. Use a local source to keep customer data on the device.
