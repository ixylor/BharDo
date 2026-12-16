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

  "documents": {
    "aadhaar": { "number": "", "name": "", "mobile": "" },  // name/mobile only if different from above
    "pan":     { "number": "", "name": "" },
    "voter":   { "epicNumber": "", "name": "", "boothNumber": "", "serialNumber": "", "form6Number": "" },
    "ration":  { "number": "", "type": "" },
    "income":  { "certificateNumber": "", "annualIncome": "" },
    "caste":   { "certificateNumber": "" },
    "domicile":{ "certificateNumber": "" }
  },

  "bank": { "accountHolder": "", "accountNumber": "", "ifsc": "", "bankName": "", "branch": "" },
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
| `derived.aadhaarName`, `panName`, `voterName` | | the name on that document, otherwise `fullName` |
| `derived.aadhaarMobile` | | Aadhaar mobile, otherwise `contact.mobile` |
| `derived.currentAddressLine`, `permanentAddressLine` | | non-empty parts joined with `, ` |
| `derived.voterIdType` | `epic` | `epic` if there is an EPIC number, `form6` if only a Form-6 number |

## Checks

Formats are checked for the fields a form uses, before filling starts: real date; Aadhaar 12 digits; PAN `ABCDE1234F`; EPIC 10-17 letters/digits, and `ABC1234567` when 10 long; mobile 10 digits starting 6-9; pincode 6 digits; IFSC `ABCD0123456`. Aadhaar's check digit is also tested, but as a warning only. Spaces and hyphens in numbers are ignored. Messages name the field and the file, never the value.
