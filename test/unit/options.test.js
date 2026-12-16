import test from "node:test";
import assert from "node:assert/strict";
import "../../src/workflows/index.js";
import "../../src/content/fields.js";

const { matchOption, normalText } = globalThis.BharDo.fields;
const option = (value, text, disabled = false) => ({ value, text, disabled });

test("matches exact value before text and normalizes spacing, NFC and Hindi nukta letters", () => {
  const byValue = option("Demo", "Different");
  const byText = option("D1", "Demo");
  assert.equal(matchOption([byValue, byText], "Demo").option, byValue);
  assert.equal(matchOption([option("V1", "फ़र्ज़ी   गाँव")], "फ़र्ज़ी गाँव").option.value, "V1");
  assert.equal(normalText("  ड़  ढ़ फ़ ज़  "), normalText("ड़ ढ़ फ़ ज़"));
  assert.equal(normalText("e\u0301"), "é");
  assert.equal(matchOption([byText], "demo").code, "OPTION_NOT_FOUND");
  assert.equal(matchOption([byText], "Dem").code, "OPTION_NOT_FOUND");
  assert.equal(matchOption([byText], "D1 ").code, "OPTION_NOT_FOUND");
});

test("distinguishes missing, placeholder-only, disabled and ambiguous choices", () => {
  const placeholders = [option("", "Choose"), option("-1", "Choose district"), option("X", "Disabled", true)];
  assert.equal(matchOption(placeholders, "Choose").code, "OPTIONS_NOT_LOADED");
  assert.equal(matchOption([option("0", "Select an option")], "0").code, "OPTIONS_NOT_LOADED");
  assert.equal(matchOption([option("0", "Zero")], "0").option.text, "Zero");
  assert.equal(matchOption([option("X", "X", true), option("Y", "Other")], "X").code, "OPTION_NOT_FOUND");
  assert.equal(matchOption([option("X", "Duplicate"), option("Y", " Duplicate ")], "Duplicate").code, "OPTION_AMBIGUOUS");
  assert.equal(matchOption([option("X", "First"), option("X", "Second")], "X").code, "OPTION_AMBIGUOUS");
});

test("site codes require the same Hindi label, and text alone cannot pick a duplicate", () => {
  const ward = (value, text) => ({ value, text, disabled: false });
  const choices = [ward("1", "भदोही"), ward("2", "रामपुर"), ward("3", "रामपुर")];
  assert.equal(matchOption(choices, { answer: { hi: "रामपुर", en: "Rampur" }, code: "3" }).option.value, "3");
  assert.equal(matchOption(choices, { answer: { hi: "रामपुर", en: "Rampur" }, code: "1" }).code, "OPTION_AMBIGUOUS");
  assert.equal(matchOption(choices, { answer: "Bhadohi", code: "2" }).option.value, "1");
  assert.equal(matchOption(choices, { answer: "Bhadoi", code: "1" }).code, "OPTION_NOT_FOUND");
  assert.equal(matchOption(choices, { answer: "Rampur", code: "3" }).code, "OPTION_AMBIGUOUS");
});

test("English and Hindi searches tolerate common spelling variations without changing exact matching", () => {
  const { placeOption, searchOptions, transliterate } = globalThis.BharDo.optionTools;
  const choices = [placeOption("भदोही", "198"), placeOption("सुरहन", "5"), placeOption("ज्ञानपुर", "998"),
    placeOption("दरगोहपुर", "6")];
  assert.deepEqual(choices.map(({ en }) => en), ["Bhadohi", "Surhan", "Gyanpur", "Dargohpur"]);
  for (const query of ["Bhadohi", "Bhadoi", "भदोही"]) assert.equal(searchOptions(choices, query)[0].code, "198");
  for (const query of ["Surhan", "Surahan", "सुरहन"]) assert.equal(searchOptions(choices, query)[0].code, "5");
  for (const query of ["Dargohpur", "Daragohpur"]) assert.equal(searchOptions(choices, query)[0].code, "6");
  assert.equal(transliterate("०१ लहरतारा"), "01 Lahartara");
});

test("drops inherent vowels within Hindi place names and preserves explicit vowels and codes", () => {
  const { transliterate } = globalThis.BharDo.optionTools;
  for (const [hi, en] of [
    ["सेलरहा", "Selarha"], ["परसिया", "Parsiya"], ["चितघटी", "Chitghati"],
    ["भगतपट्टी", "Bhagatpatti"], ["बेलगाई", "Belgai"], ["फतेह नगर", "Fateh Nagar"],
    ["तप्‍पा", "Tappa"], ["ZA (अ0न0 पा0)", "ZA (A0N0 Pa0)"], ["औराई्", "Aurai"]
  ]) assert.equal(transliterate(hi), en, hi);
});

test("a name whose brackets the site encodes twice still matches", () => {
  const { matchStored } = globalThis.BharDo.optionTools;
  const page = [{ code: "413", hi: "12 गोलाघाट &#40;रामनगर&#41;", en: "12 Golaghat" }];
  assert.equal(matchStored(page, { hi: "12 गोलाघाट (रामनगर)", en: "12 Golaghat (Ramnagar)" }, "413").length, 1);
});
