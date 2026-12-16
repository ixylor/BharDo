import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getWorkflow } from "../../src/workflows/index.js";
import { findOption, listOptions } from "../../src/data/options.js";
import { dateParts, derive } from "../../src/data/derive.js";
import { aadhaarChecksum, checkFormat, inspectRecord, compareChoice, listedOption } from "../../src/data/validate.js";

const workflow = await getWorkflow("cm-kamal");
const sample = async (id) => JSON.parse(await readFile(new URL("../../data/samples/" + id + ".json", import.meta.url)));

test("names, family, dates, source facts, and completed age are derived from known values", () => {
  const result = derive({
    name: { firstName: " Demo ", middleName: " Person ", lastName: "" },
    nameHindi: { firstName: "नमूना", lastName: "व्यक्ति" },
    family: { father: "Demo Father", mother: { firstName: "Demo", lastName: "Mother" }, spouse: "Demo Spouse" },
    gender: "female", maritalStatus: "married",
    dob: { dd: "02", mm: "09", yy: "1995" },
    documents: {
      aadhaar: { name: "DEMO PERSON", dob: { dd: "03", mm: "09", yy: "1995" } },
      voter: { name: { firstName: "Demo" }, dob: { dd: "31", mm: "02", yy: "1995" } }
    }
  }, new Date(2026, 8, 1));
  assert.deepEqual(result.derived, {
    fullName: "Demo Person", fullNameHindi: "नमूना व्यक्ति",
    fatherName: "Demo Father", motherName: "Demo Mother", spouseName: "Demo Spouse",
    fatherOrHusbandName: "Demo Spouse", dobSlash: "02/09/1995", dobDash: "02-09-1995",
    dobIso: "1995-09-02", age: "30",
    names: [
      { source: "profile", value: "Demo Person" }, { source: "aadhaar", value: "DEMO PERSON" },
      { source: "voter", value: "Demo" }
    ],
    dobs: [{ source: "profile", value: "1995-09-02" }, { source: "aadhaar", value: "1995-09-03" }]
  });
  assert.equal(derive(result, new Date(2026, 8, 2)).derived.age, "31");
  assert.equal(derive({ ...result, maritalStatus: "widowed" }).derived.fatherOrHusbandName, "Demo Spouse");
  assert.equal(derive({ ...result, gender: "male" }).derived.fatherOrHusbandName, "Demo Father");
  assert.equal(derive({ ...result, family: { father: "Demo Father" } }).derived.fatherOrHusbandName, undefined);
});

test("missing facts yield no invented values and invalid dates never roll into the next month", () => {
  assert.deepEqual(derive({}).derived, { names: [], dobs: [] });
  for (const dob of [
    { dd: "29", mm: "02", yy: "1900" }, { dd: "31", mm: "04", yy: "2000" },
    { dd: "00", mm: "05", yy: "2000" }, { dd: "01", mm: "13", yy: "2000" },
    { dd: "01", mm: "01", yy: "0000" }, { dd: "01", mm: "01", yy: "00" }, { dd: "01" }
  ]) {
    assert.equal(dateParts(dob), undefined);
    assert.equal(derive({ dob }).derived.dobIso, undefined);
  }
  assert.equal(derive({ dob: { dd: "29", mm: "02", yy: "2000" } }).derived.dobIso, "2000-02-29");
  assert.equal(derive({ dob: { dd: "02", mm: "Sep", yy: "1995" } }).derived.dobIso, "1995-09-02");
  assert.equal(derive({ dob: { dd: "02", mm: "01", yy: "2030" } }, new Date(2026, 0, 1)).derived.age, undefined);
});

test("address lines, Aadhaar mobile precedence and both voter routes", () => {
  const record = {
    address: {
      current: { area: "rural", house: "1", street: "Demo Street", landmark: "", village: "Demo Village", district: "Demo District", pincode: "000001" },
      permanent: { sameAsCurrent: "yes" }
    },
    contact: { mobile: "6000000010" },
    documents: { aadhaar: { mobile: "6000000020" }, voter: { form6Number: "TEST01", epicNumber: "ZZZ0000010" } }
  };
  const first = derive(record).derived;
  assert.equal(first.currentAddressLine, "1, Demo Street, Demo Village, Demo District, 000001");
  assert.equal(first.permanentAddressLine, first.currentAddressLine);
  assert.equal(first.aadhaarMobile, "6000000020");
  assert.equal(first.voterIdType, "epic");
  record.documents.aadhaar.mobile = "";
  record.documents.voter.epicNumber = "";
  record.address.permanent = { city: "Demo City", ward: "2", state: "Demo State" };
  const second = derive(record).derived;
  assert.equal(second.permanentAddressLine, "Demo City, 2, Demo State");
  assert.equal(second.aadhaarMobile, "6000000010");
  assert.equal(second.voterIdType, "form6");
});

test("all documented formats enforce their patterns while ignoring numeric separators", () => {
  const cases = {
    aadhaar: [["0000-0000 0001"], ["00000000001", "A00000000001"]],
    pan: [["ABCDE 1234-F"], ["ABCD1234F", "ABCDE1234"]],
    epic: [["ZZZ 0000001", "A1B2C3D4E5F", "ZZ000000000000000"], ["AB12345678", "ABC123456", "ZZ0000000000000000", "ZZ*00000010"]],
    mobile: [["60000-00001", "9999999999"], ["5000000001", "600000001", "60000000001"]],
    pincode: [["000-001"], ["00001", "00001A"]],
    ifsc: [["ABCD0-123456"], ["ABCD1123456", "ABC00123456", "ABCD012345"]],
    dob: [[{ dd: "29", mm: "02", yy: "2000" }], [{ dd: "29", mm: "02", yy: "2025" }, "29/02/2000"]]
  };
  for (const [format, [valid, invalid]] of Object.entries(cases)) {
    for (const value of valid) assert.equal(checkFormat(format, value), true, format);
    for (const value of invalid) assert.equal(checkFormat(format, value), false, format);
  }
  assert.equal(aadhaarChecksum("0000 0000-0003"), true);
  assert.equal(aadhaarChecksum("000000000001"), false);
  assert.equal(aadhaarChecksum("bad"), false);
});

test("preflight validates the applicable route, limits and enums without quoting record values", async () => {
  const epic = await sample("rural-epic");
  const ready = inspectRecord(epic, workflow, { name: "voter" });
  assert.deepEqual(ready.errors, []);
  assert.equal(ready.values["confirm-name"], "Seema Example");
  assert.equal(ready.values["mobile-again"], ready.values.mobile);
  assert.equal(ready.values["alt-again"], ready.values["alt-mobile"]);
  assert.ok(ready.warnings.some((warning) => warning.includes("check digit")));
  assert.equal(inspectRecord(await sample("urban"), workflow).errors.length, 0);
  const form6 = await sample("rural-form6");
  assert.deepEqual(inspectRecord(form6, workflow).prompts, []);
  form6.documents.voter.form6Number = "X".repeat(25);
  form6.documents.pan = { number: "unused invalid value" };
  form6.maritalStatus = "WRONG";
  form6.contact.alternateMobile = "5000000000";
  const invalid = inspectRecord(form6, workflow);
  assert.deepEqual(invalid.errors, [
    "Form-6 number is too long.", "Marital status has an unsupported value.", "Alternate mobile has an invalid format."
  ]);
  assert.equal(invalid.values.tehsil.answer.en, "Demo Tehsil");
  assert.deepEqual(inspectRecord([], workflow).errors, ["Use a JSON object with strings for all customer facts."]);
  assert.ok(inspectRecord({}, workflow).missing.includes("EPIC or Form-6 number is missing."));
  assert.deepEqual(inspectRecord({}, workflow).errors, []);
  epic.documents.aadhaar.mobile = 6000000001;
  assert.ok(inspectRecord(epic, workflow).errors.includes("Aadhaar mobile uses a fact with an invalid format."));
});

test("the workflow ships the full sector and business catalog and keeps site codes separate in preflight", async () => {
  const sectors = await listOptions(workflow.id, "sector");
  assert.equal(sectors.length, 16);
  const lists = await Promise.all(sectors.map(({ code }) => listOptions(workflow.id, "business", { sector: code })));
  assert.equal(lists.flat().length, 513);
  for (const rows of [sectors, ...lists]) {
    assert.ok(rows.length, "each sector must have businesses");
    assert.equal(new Set(rows.map(({ code }) => code)).size, rows.length);
    for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(), ["code", "en", "hi"]);
      for (const value of Object.values(row)) assert.ok(typeof value === "string" && value.trim());
      assert.doesNotMatch(row.en, /\p{Script=Devanagari}/u);
    }
  }
  const sewing = await listOptions(workflow.id, "business", { sector: "10" });
  assert.equal(sewing.find(({ hi }) => hi === "नाइटी सिलाई").en, "Nightie stitching");
  assert.equal(sewing.find(({ hi }) => hi === "साड़ी पुनर्विक्रय").en, "Saree resale");
  const nightie = sewing.find(({ en }) => en === "Nightie stitching");
  assert.deepEqual(await findOption(workflow.id, "business", { sector: "10" }, nightie.code), nightie);
  assert.deepEqual(await findOption(workflow.id, "business", { sector: "10" }, nightie.hi), nightie);
  assert.deepEqual(await findOption(workflow.id, "business", { sector: "10" }, nightie.en), nightie);
  assert.equal(await findOption(workflow.id, "business", { sector: "10" }, { code: nightie.code, hi: "कृषि" }), undefined);
  assert.deepEqual(await listOptions(workflow.id, "business", { sector: "constructor" }), []);
  assert.deepEqual(await listOptions(workflow.id, "district", { route: "missing" }), []);
  assert.deepEqual(await listOptions("missing", "district", { route: "rural" }), []);
  const record = await sample("rural-form6");
  record.address.current.district = "Lucknow";
  assert.deepEqual(inspectRecord(record, workflow).values.district, { answer: "Lucknow", code: "D1" });
  record.address.current.district = "Unknown district";
  delete record.forms["cm-kamal"].sector;
  const result = inspectRecord(record, workflow);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.missing, ["Sector is missing."]);
  assert.equal(result.values.district.answer, "Unknown district");
  const addressWorkflow = { steps: [{ id: "address", label: "Address", type: "text", value: "derived.currentAddressLine" }] };
  assert.equal(inspectRecord(await sample("rural-form6"), addressWorkflow).values.address,
    "Demo Village, Demo Block, Demo Tehsil, Agra");
});

test("different sources require a choice and agreed sources use preference or show a warning", async () => {
  const epic = await sample("rural-epic");
  const result = inspectRecord(epic, workflow);
  assert.equal(result.nameMismatch, true);
  assert.deepEqual(result.prompts[0].groups, [
    { value: "Sima Example", sources: ["profile", "aadhaar"] },
    { value: "Seema Example", sources: ["voter"] }
  ]);
  assert.equal(result.values["confirm-name"], undefined);
  assert.equal(inspectRecord(epic, workflow, { name: "unknown" }).prompts.length, 1);
  epic.documents.voter.name = "S.I.M.A Example";
  assert.equal(compareChoice("S. I M A  Example"), compareChoice("Sima Example"));
  assert.notEqual(compareChoice("Sima-Example"), compareChoice("Sima Example"));
  assert.equal(inspectRecord(epic, workflow).choices.name, "aadhaar");
  delete epic.documents.aadhaar.name;
  const fallback = inspectRecord(epic, workflow);
  assert.equal(fallback.values["confirm-name"], "Sima Example");
  assert.equal(fallback.choices.name, "profile");
  assert.ok(fallback.warnings.some((warning) => warning.includes("document has no value")));
});

test("workflows can ask which date of birth to use", () => {
  const identity = { steps: [{ id: "dob", type: "text", label: "Date of birth", choice: "dob", prefer: "aadhaar" }] };
  const record = {
    dob: { dd: "01", mm: "01", yy: "2000" },
    documents: { aadhaar: { dob: { dd: "02", mm: "01", yy: "2000" } } }
  };
  assert.equal(inspectRecord(record, identity).prompts.length, 1);
  assert.equal(inspectRecord(record, identity, { dob: "aadhaar" }).values.dob, "2000-01-02");
});
