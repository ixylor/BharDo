# Customer format

One JSON file per customer in `data/customer/`, for example `data/customer/1.json`. The file name is the customer id. It describes the **person**, not any one form, so every form can read from the same file.

- Every field is optional. `""` or a missing field both mean "not known". A form checks only the fields it needs.
- Store each fact once. Anything that can be worked out from other facts is a **derived value** and is never stored.
- All values are strings, so leading zeros survive.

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
      "house": "", "street": "", "landmark": "",
      "village": "", "gramPanchayat": "", "block": "",      // rural
      "city": "", "ward": "",                               // urban
      "tehsil": "", "district": "", "state": "", "pincode": ""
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
    "cm-kamal": { "sector": "", "business": "" }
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

## When documents disagree

The same person can be "Sima Kumari" on Aadhaar and "Seema Kumari" on the voter card. BharDo never picks silently.

- A workflow step reads such a fact as a **choice**: `choice: "name"` (or `"dob"`), with `prefer: "aadhaar"` when the form says which document it wants.
- Before filling starts, all choices the form needs are collected. If every known value is the same, it is used without asking. Comparison ignores letter case, spacing and dots, and nothing else: `Sima` and `Seema` are different.
- If they differ, the panel asks once per fact, showing each distinct value and the documents it comes from. The preferred document is labelled "This form asks for the Aadhaar name", but **nothing is preselected** and filling does not start until the operator chooses.
- If they agree but the preferred document's own value is missing, use the agreed value and say so in the panel.
- The answer is kept with the run, as the source (`aadhaar`), so reloads, retries and "start again" do not ask twice. A new run asks again. History records the source, never the value.

## Checks

Formats are checked for the fields a form uses, before filling starts: real date; Aadhaar 12 digits; PAN `ABCDE1234F`; EPIC 10-17 letters/digits, and `ABC1234567` when 10 long; mobile 10 digits starting 6-9; pincode 6 digits; IFSC `ABCD0123456`. Aadhaar's check digit is also tested, but as a warning only. Spaces and hyphens in numbers are ignored. Messages name the field and the file, never the value.
