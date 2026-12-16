import { dateParts, derivationNeeds, derive } from "./derive.js";
import "../workflows/options.js";

const formats = {
  aadhaar: /^\d{12}$/,
  pan: /^[A-Z]{5}\d{4}[A-Z]$/,
  epic: /^(?:[A-Z]{3}\d{7}|[A-Z0-9]{11,17})$/,
  mobile: /^[6-9]\d{9}$/,
  pincode: /^\d{6}$/,
  ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/
};
const numberedFormats = new Set(["aadhaar", "pan", "epic", "mobile", "pincode", "ifsc", "number"]);
const factFormats = {
  "documents.aadhaar.number": "aadhaar", "documents.pan.number": "pan",
  "documents.voter.epicNumber": "epic", "documents.voter.form6Number": "number",
  "bank.ifsc": "ifsc"
};

export function factFormat(path) {
  if (!path) return undefined;
  const key = path.split(".").at(-1);
  if (key === "dob" || key === "pincode") return key;
  if (key === "mobile" || key === "alternateMobile") return "mobile";
  return factFormats[path];
}

export function cleanValue(value, format) {
  const trimmed = value.trim();
  return numberedFormats.has(format) ? trimmed.replace(/[\s-]/g, "") : trimmed;
}

export function checkFormat(format, value) {
  if (format === "dob") return Boolean(dateParts(value));
  return typeof value === "string" && (formats[format]?.test(cleanValue(value, format)) ?? true);
}

const multiplication = [
  "0123456789", "1234067895", "2340178956", "3401289567", "4012395678",
  "5987604321", "6598710432", "7659821043", "8765932104", "9876543210"
];
const permutation = ["0123456789", "1576283094", "5803796142", "8916043527",
  "9453126870", "4286573901", "2793806415", "7046913258"];

export function aadhaarChecksum(value) {
  if (!checkFormat("aadhaar", value)) return false;
  return [...cleanValue(value, "aadhaar")].reverse().reduce((digit, next, index) =>
    Number(multiplication[digit][permutation[index % 8][next]]), 0) === 0;
}

export function getPath(record, path) {
  return path?.split(".").reduce((object, key) => object?.[key], record);
}

export function applies(step, record) {
  return globalThis.BharDo.optionTools.appliesTo(step, (path) => {
    const value = getPath(record, path);
    return typeof value === "string" ? value.trim() : value;
  });
}

export function compareChoice(value) {
  return value.toLowerCase().replace(/[\s.]/g, "");
}

export function listedOption(options, value, allowNumber = false) {
  if (allowNumber && /^[1-9]\d*$/.test(value)) return options[Number(value) - 1];
  const normalize = (text) => text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
  const exact = normalize(value);
  return options.find(({ text, aliases = [] }) => [text, ...aliases].some((item) => normalize(item) === exact));
}

export function inspectValue(step, rawValue) {
  const label = step.id === "voter-type" ? "EPIC or Form-6 number" : step.label;
  const format = step.format ?? factFormat(step.value);
  if (rawValue === undefined || (typeof rawValue === "string" && !cleanValue(rawValue, format))) {
    return { missing: true, message: label + " is missing." };
  }
  if (step.list && globalThis.BharDo.optionTools.bilingual(rawValue)) return { value: rawValue };
  if (format === "dob") {
    const date = dateParts(rawValue);
    return date ? { value: [date.yy, date.mm, date.dd].join("-") }
      : { code: "BAD_DATA", message: label + " has an invalid date." };
  }
  if (typeof rawValue !== "string") return { code: "BAD_DATA", message: label + " must be text." };
  const value = cleanValue(rawValue, format);
  if (step.type === "radio" && !Object.hasOwn(step.options, value)) {
    return { code: "BAD_DATA", message: label + " has an unsupported value." };
  }
  if (format && !checkFormat(format, value)) {
    return { code: "BAD_DATA", message: label + " has an invalid format." };
  }
  if (step.maxLength && value.length > step.maxLength) {
    return { code: "BAD_DATA", message: label + " is too long." };
  }
  if (step.type === "select" && step.options) {
    const option = listedOption(step.options, value);
    return option ? { value: option.text } : { code: "OPTION_NOT_FOUND", message: label + " is outside the form's list." };
  }
  return { value };
}

export function disagreements(record) {
  const { names, dobs } = derive(record).derived;
  return [["name", names], ["date of birth", dobs]]
    .filter(([, facts]) => new Set(facts.map(({ value }) => compareChoice(value))).size > 1)
    .map(([label, facts]) => ({ label, sources: facts.map(({ source }) => source) }));
}

function choicesFor(step, record) {
  const groups = new Map();
  const facts = record.derived[step.choice === "dob" ? "dobs" : "names"];
  for (const fact of facts) {
    const key = compareChoice(fact.value);
    if (!groups.has(key)) groups.set(key, { value: fact.value, sources: [] });
    const group = groups.get(key);
    group.sources.push(fact.source);
    if (fact.source === step.prefer) group.value = fact.value;
  }
  return [...groups.values()];
}

function supplied(value) {
  if (typeof value === "string") return Boolean(value.trim());
  if (value && typeof value === "object") return Object.values(value).some(supplied);
  return value !== undefined;
}

function malformed(path, value) {
  if (!supplied(value)) return false;
  if (factFormat(path) === "dob") return !dateParts(value);
  if (typeof value === "string") return false;
  if (/^address\.(?:current|permanent)\.(?:district|tehsil|block|city|ward|village|gramPanchayat)$/.test(path) &&
      globalThis.BharDo.optionTools.bilingual(value)) return false;
  if (/(?:^|\.)(?:name|nameHindi)$|^family\.(?:father|mother|spouse)$/.test(path)) {
    return !value || typeof value !== "object" || Array.isArray(value) ||
      ["firstName", "middleName", "lastName"].some((part) => Object.hasOwn(value, part) && typeof value[part] !== "string");
  }
  return true;
}

function badDerivedFact(step, record) {
  const requirements = derivationNeeds(step.value, record);
  if (!requirements) return undefined;
  const paths = requirements.needs.map((need) => typeof need === "string" ? need : need.path);
  const candidates = requirements.alternative ? paths.filter((path) => supplied(getPath(record, path))).slice(0, 1) : paths;
  return candidates.find((path) => malformed(path, getPath(record, path)));
}

export function inspectRecord(raw, workflow, answers = {}) {
  const errors = [];
  const missing = [];
  const unavailable = [];
  const warnings = [];
  const prompts = [];
  const choices = {};
  const values = {};
  const issues = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { errors: ["Use a JSON object with strings for all customer facts."], missing, unavailable, warnings, prompts };
  }
  const record = derive(raw);
  const optionTools = globalThis.BharDo.optionTools;
  const branches = Object.fromEntries(workflow.steps.flatMap(optionTools.conditions)
    .map(({ path }) => {
      const value = getPath(record, path);
      return [path, typeof value === "string" ? value.trim() : value ?? null];
    }));
  const seen = new Set();
  const checked = new Set();
  for (const step of workflow.steps) {
    if (step.type === "human") continue;
    const active = applies(step, record);
    if (step.choice) {
      const groups = choicesFor(step, record);
      const preferred = groups.find((group) => group.sources.includes(step.prefer));
      const answered = groups.find((group) => group.sources.includes(answers?.[step.choice]));
      const selected = groups.length === 1 ? groups[0] : answered;
      if (!groups.length && !step.optional) {
        issues[step.id] = { missing: true };
        if (active && !seen.has(step.choice)) missing.push(step.label + " is missing.");
      }
      if (active && !seen.has(step.choice)) {
        const fact = step.choice === "dob" ? "dob" : "name";
        const candidates = [record, ...Object.values(record.documents ?? {})];
        if (candidates.some((source) => malformed(fact, source?.[fact]))) {
          errors.push(step.label + (fact === "dob" ? " has an invalid date." : " has an invalid name."));
        }
        if (groups.length === 1 && step.prefer && !preferred) {
          warnings.push(step.label + " uses another source because the requested document has no value.");
        }
        if (groups.length > 1 && !answered) prompts.push({
          fact: step.choice, label: step.label, prefer: step.prefer, groups
        });
        if (selected) choices[step.choice] = answered && !Object.hasOwn(choices, step.choice)
          ? answers[step.choice]
          : (preferred === selected ? step.prefer : selected.sources[0]);
        seen.add(step.choice);
      }
      if (selected) {
        const facts = record.derived[step.choice === "dob" ? "dobs" : "names"];
        values[step.id] = facts.find((fact) => fact.source === choices[step.choice])?.value ?? selected.value;
      }
      continue;
    }

    let result = inspectValue(step, getPath(record, step.value));
    const badFact = badDerivedFact(step, record);
    if (badFact) {
      const reason = factFormat(badFact) === "dob" ? " has an invalid date." : " uses a fact with an invalid format.";
      result = { code: "BAD_DATA", message: step.label + reason };
    }
    if (result.code || (result.missing && !step.optional)) issues[step.id] = result;
    const checkKey = [step.value, step.format, step.maxLength].join(":");
    if (active && !checked.has(checkKey)) {
      if (result.code === "BAD_DATA") errors.push(result.message);
      if (result.code === "OPTION_NOT_FOUND") unavailable.push(result.message);
      if (result.missing && !step.optional) missing.push(result.message);
      if (step.format === "aadhaar" && result.value && !aadhaarChecksum(result.value)) {
        warnings.push("Aadhaar number has an invalid check digit.");
      }
      checked.add(checkKey);
    }
    if (result.value) values[step.id] = step.list
      ? { answer: result.value, code: getPath(record, optionTools.codePath(workflow, step.list)) }
      : result.value;
  }
  const aadhaar = record.derived.names.find(({ source }) => source === "aadhaar");
  const voter = record.derived.names.find(({ source }) => source === "voter");
  const nameMismatch = Boolean(aadhaar && voter && compareChoice(aadhaar.value) !== compareChoice(voter.value));
  return { record, values, issues, branches, choices, errors, missing, unavailable, warnings, prompts, nameMismatch };
}
