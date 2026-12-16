# Customer format

One JSON file per customer in `data/customer/`, for example `data/customer/1.json`. The file name is the customer id. It describes the **person**, not any one form, so every form can read from the same file.

- Every field is optional. `""` or a missing field both mean "not known". A form checks only the fields it needs.
- Store each fact once. Anything that can be worked out from other facts is a **derived value** and is never stored.
- Text and codes are strings, so leading zeros survive. Picked options can hold a pair of strings for their Hindi and English names.

```jsonc
{
  "name":   { "firstName": "", "middleName": "", "lastName": "" },
  "nameHindi": { "firstName": "", "middleName": "", "lastName": "" },
  "dob":    { "dd": "02", "mm": "09", "yy": "1995" },      // yy is the full year
  "gender": "female",                                       // female | male | other
  "maritalStatus": "married",                               // married | unmarried | divorced | widowed
  "category": "obc",                                        // general | obc | sc | st | ews
  "religion": "",

  "family": {
    "father": { "firstName": "", "middleName": "", "lastName": "" },
    "mother": { "firstName": "", "middleName": "", "lastName": "" },
    "spouse": { "firstName": "", "middleName": "", "lastName": "" }
  },

  "contact": { "mobile": "", "alternateMobile": "", "email": "" },

  "address": {
    "current": {
      "area": "rural",                                      // rural | urban
      "urbanType": "",                                      // corporation | town when urban
      "house": "", "street": "", "landmark": "",
      "village": "", "gramPanchayat": "", "block": "",      // rural
      "city": "", "ward": "",                               // urban
      "tehsil": "", "district": {"hi": "भदोही", "en": "Bhadohi"}, "state": "", "pincode": ""
    },
    "permanent": { "sameAsCurrent": "yes" }                 // or the same fields as current
  },

  // Each document holds what is PRINTED ON IT, even when it differs from the facts above.
  // Any document may have: name, nameHindi, dob, fatherName, spouseName, address. Names use the
  // same three parts, or one string when the parts are unclear: "name": "SEEMA KUMARI"
  "documents": {
    "aadhaar":  { "number": "", "name": { "firstName": "", "middleName": "", "lastName": "" }, "dob": { "dd": "", "mm": "", "yy": "" }, "mobile": "" },
    "pan":      { "number": "", "name": {}, "dob": {}, "fatherName": "" },
    "voter":    { "epicNumber": "", "name": {}, "boothNumber": "", "serialNumber": "", "form6Number": "" },
    "ration":   { "number": "", "name": {}, "type": "" },
    "income":   { "certificateNumber": "", "name": {}, "annualIncome": "" },
    "caste":    { "certificateNumber": "", "name": {} },
    "domicile": { "certificateNumber": "", "name": {} },
    "marksheet":{ "rollNumber": "", "name": {}, "dob": {} },
    "bank":     { "name": {} }
  },

  "bank": { "accountNumber": "", "ifsc": "", "bankName": "", "branch": "" },
  "education": { "highest": "", "board": "", "year": "" },

  "forms": {                                                // answers only one form asks for
    "cm-kamal": { "sector": "", "business": "", "codes": {"district": "198"} }
  }
}
```

## Derived values

Workflows read these as `derived.*`. They are worked out when a run starts, from facts in the file. **Nothing is ever invented**: if a needed fact is missing, the derived value is missing too.

| value | example | rule |
|---|---|---|
| `derived.fullName` | `Sima Kumari` | non-empty name parts joined with one space |
| `derived.fullNameHindi` | `सीमा कुमारी` | same, from `nameHindi` |
| `derived.fatherName`, `motherName`, `spouseName` | | same, from `family` |
| `derived.fatherOrHusbandName` | | spouse if married or widowed and female, otherwise father |
| `derived.dobSlash`, `dobDash`, `dobIso` | `02/09/1995`, `02-09-1995`, `1995-09-02` | only when the date is real |
| `derived.age` | `31` | completed years today |
| `derived.names` | | every known name with its source: `[{ source: "profile", value }, { source: "aadhaar", value }, ...]` |
| `derived.dobs` | | the same for dates of birth |
| `derived.aadhaarMobile` | | Aadhaar mobile, otherwise `contact.mobile` |
| `derived.currentAddressLine`, `permanentAddressLine` | | non-empty parts joined with `, ` |
| `derived.voterIdType` | `epic` | `epic` if there is an EPIC number, `form6` if only a Form-6 number |

## Adding and updating customers

`npm run customer` asks for a customer's details in the terminal and writes `data/customer/<id>.json`. Choose the customer first, then choose the form even when there is only one. The menu shows how many details each form still needs. After selection the script shows the form, customer, and separate required and optional counts. It reuses facts already saved for the customer across forms.

```
npm run customer                 choose a customer (or new), then a form
npm run customer -- 1            go straight to customer 1, then choose a form
npm run customer -- 1 --form cm-kamal  skip the form prompt
npm run customer -- 1 --edit     change details that are already filled in
npm run customer -- 1 --hindi    show Hindi alongside English
npm run customer -- 1 --refresh  get public option lists from the live form
npm run customer -- --check      check every customer against every form without writing
```

- **The workflow decides the questions.** Rural asks for block and village, a town uses `city` for the town body, and a city corporation uses `ward`. An EPIC number means no Form-6 number. Derived values name the facts they need, so `derived.fullName` leads to the name parts.
- Questions follow the workflow's section headings and field order. Progress such as `[3 of 9]` counts the details asked in this interview. The total updates as answers open or close branches. Bad answers are explained and asked again.
- Optional questions say so; Enter skips. Skipping is not stored, so they are offered again next time.
- For a form with a name `choice`, ask for the name on each document that form uses. Enter means "same as the main name" and stores that name.
- **Dates are forgiving on input, strict in the file.** `2 Sep 1995`, `02/09/1995`, `2-9-1995` and `September` are all understood, day first. Stored as `dd: "02", mm: "09", yy: "1995"`. Month names written by hand in a file (`"mm": "Sep"`) also work everywhere dates are read. Two-digit years are refused, not guessed.
- Every answer is saved at once (write a temporary file, then rename), so Ctrl+C never loses work or damages a file. Unknown fields already in the file are kept. A file that is not valid JSON is reported and left alone.
- `--edit` asks for the form unless you pass `--form`. It lists that form's filled fields first, followed by **Other details**. Choose a number to edit. Aadhaar, PAN and bank numbers are shown masked.
- It ends with what is still missing, and any document names or dates of birth that disagree.
- Customer details stay local. Only the terminal script reads public address lists over the network.

For district, tehsil, block, village, town body, ward, sector and business, pick a number from the form's list. Search larger lists by a few letters, or press Enter to browse. English is shown by default. Search accepts variants such as Surhan and Surahan. Equal names are marked with their codes so you can distinguish them.

A pick saves `{"hi": "भदोही", "en": "Bhadohi"}` at the normal record path. Reusable facts such as district stay in the shared customer profile. Form-specific answers such as sector and business live under `forms.cm-kamal`. All CM-KAMAL codes live under `forms.cm-kamal.codes`, using `district`, `tehsil`, `block`, `village`, `townBody`, `ward`, `sector` or `business`. Changing a parent clears the picks and codes below it. A code is used only when the form option still has the matching Hindi label.

Plain strings are still accepted in files. The next interview offers those fields again, with a yes-or-no confirmation when one option is a clear match. `--check` reports picks that need attention offline. The interview uses the bundled list first, then a saved live list, then the public form. If those sources supply no choices, you can save a temporary typed answer and choose from the list next time.

## When documents disagree

The same person can be "Sima Kumari" on Aadhaar and "Seema Kumari" on the voter card. BharDo never picks silently.

- A workflow step reads such a fact as a **choice**: `choice: "name"` (or `"dob"`), with `prefer: "aadhaar"` when the form says which document it wants.
- Before filling starts, all choices the form needs are collected. If every known value is the same, it is used without asking. Comparison ignores letter case, spacing and dots, and nothing else: `Sima` and `Seema` are different.
- If they differ, the panel asks once per fact, showing each distinct value and the documents it comes from. The preferred document is labelled "This form asks for the Aadhaar name", but **nothing is preselected** and filling does not start until the operator chooses.
- If they agree but the preferred document's own value is missing, use the agreed value and say so in the panel.
- The answer is kept with the run, as the source (`aadhaar`), so reloads, retries and "start again" do not ask twice. A new run asks again. History records the source, never the value.

## Checks

Formats are checked for the fields a form uses, before filling starts: real date; Aadhaar 12 digits; PAN `ABCDE1234F`; EPIC 10-17 letters/digits, and `ABC1234567` when 10 long; mobile 10 digits starting 6-9; pincode 6 digits; IFSC `ABCD0123456`. Aadhaar's check digit is also tested, but as a warning only. Spaces and hyphens in numbers are ignored. Messages name the field and the file, never the value.
