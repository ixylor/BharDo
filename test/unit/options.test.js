import test from "node:test";
import assert from "node:assert/strict";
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
