import { derivationNeeds, derive, fullName } from "./derive.js";
import { applies, factFormat, getPath, inspectValue, listedOption } from "./validate.js";

const preferredLabels = {
  "name.firstName": "First name", "name.middleName": "Middle name", "name.lastName": "Last name",
  "documents.aadhaar.mobile": "Aadhaar mobile", "contact.mobile": "Contact mobile",
  "documents.voter.epicNumber": "EPIC number", "documents.voter.form6Number": "Form-6 number",
  "documents.aadhaar.number": "Aadhaar number", "documents.pan.number": "PAN number",
  "bank.accountNumber": "Bank account number", dob: "Date of birth"
};
const names = ["firstName", "middleName", "lastName"];
const humanize = (value) => value.replace(/([a-z])([A-Z])/g, "$1 $2")
  .replace(/^./, (letter) => letter.toUpperCase());
const sectionNames = { aadhaar: "Aadhaar", pan: "PAN", voter: "Voter", dob: "Date of birth" };
const labelFor = (path) => preferredLabels[path] ?? path.split(".").slice(-2)
  .map((part) => sectionNames[part] ?? humanize(part)).join(" ");

export function hasFact(value) {
  if (typeof value === "string") return Boolean(value.trim());
  if (value && typeof value === "object") return Object.values(value).some(hasFact);
  return value !== undefined && value !== null;
}

export function questionFor(path, workflow, parent) {
  const direct = workflow?.steps.find((step) => step.value === path && step.type !== "human");
  const definition = direct ?? { type: "text" };
  const format = definition.format ?? factFormat(path);
  const label = direct?.label ?? preferredLabels[path] ?? labelFor(path);
  const options = definition.type === "radio"
    ? Object.keys(definition.options).map((text) => ({ text }))
    : definition.options;
  return {
    path, label, format, options, optional: Boolean(parent?.optional ?? definition.optional),
    validation: { ...definition, value: path, label, format },
    list: definition.list,
    formSpelling: definition.type === "select" && !options && !definition.list
  };
}

function expand(path, workflow, record, parent, editing) {
  const profileName = /^name(?:Hindi)?$|^family\.(father|mother|spouse)$/.test(path);
  if (!profileName) return [questionFor(path, workflow, parent)];
  if (typeof getPath(record, path) === "string" && hasFact(getPath(record, path))) {
    return editing ? [questionFor(path, workflow, parent)] : [];
  }
  return names.map((part, index) => ({
    ...questionFor(path + "." + part, workflow, parent), optional: Boolean(parent?.optional || index > 0)
  }));
}

function documentSources(step, workflow, record) {
  const paths = workflow.steps.filter((item) => item.value && applies(item, record)).flatMap(({ value }) => {
    const dependencies = derivationNeeds(value, record)?.needs ?? [];
    return [value, ...dependencies.map((item) => typeof item === "string" ? item : item.path)];
  });
  return [...new Set([step.prefer, ...paths.map((path) => /^documents\.([^.]+)\./.exec(path)?.[1])].filter(Boolean))];
}

function forChoice(step, workflow, record, derived, editing) {
  const kind = step.choice === "dob" ? "dob" : "name";
  const profile = expand(kind, workflow, record, step, editing);
  return [...profile, ...documentSources(step, workflow, derived).map((source) => {
    const question = questionFor("documents." + source + "." + kind, workflow, step);
    const defaultValue = kind === "name" ? fullName(record.name) : undefined;
    return {
      ...question, defaultValue, optional: question.optional || Boolean(defaultValue)
    };
  })];
}

function questionsFor(step, workflow, record, editing) {
  const derived = derive(record);
  if (step.type === "human" || (!editing && !applies(step, derived))) return [];
  if (step.choice) return forChoice(step, workflow, record, derived, editing);
  if (!step.value) return [];
  const requirements = derivationNeeds(step.value, record);
  if (!requirements) return expand(step.value, workflow, record, step, editing);
  if (!editing && requirements.alternative && hasFact(getPath(derived, step.value))) return [];
  return requirements.needs.flatMap((need, index) => {
    const { path, optional } = typeof need === "string" ? { path: need } : need;
    const nextPath = requirements.needs[index + 1];
    const useNext = requirements.alternative && nextPath;
    return expand(path, workflow, record, { optional: step.optional || optional || Boolean(useNext) }, editing)
      .map((question) => ({
        ...question, nextLabel: useNext ? questionFor(nextPath, workflow).label : undefined
      }));
  });
}

export function workflowQuestions(workflow, record, editing = false) {
  const byPath = new Map();
  for (const step of workflow.steps) {
    for (const question of questionsFor(step, workflow, record, editing)) {
      const previous = byPath.get(question.path);
      if (!previous || (previous.optional && !question.optional)) {
        byPath.set(question.path, { ...question, section: previous?.section ?? step.section });
      }
    }
  }
  return [...byPath.values()];
}

export function validateAnswer(question, input) {
  if (question.options) {
    const choice = listedOption(question.options, input, true);
    if (!choice) return { error: "Choose an option by number or name." };
    input = choice.text;
  }
  const result = inspectValue(question.validation, input);
  return result.value === undefined ? { error: result.message } : { value: result.value };
}

function storedQuestions(workflow, record, parts = []) {
  return Object.entries(record).flatMap(([key, value]) => {
    // The file is allowed to contain unknown keys. Only address keys that can be edited unambiguously.
    if (key.includes(".") || key === "derived") return [];
    const path = [...parts, key].join(".");
    if (parts.length === 2 && parts[0] === "forms" && key === "codes") return [];
    if (!hasFact(value)) return [];
    const question = questionFor(path, workflow);
    if (typeof value === "string" || question.format === "dob" || question.list) return [{ ...question, value }];
    return value && typeof value === "object" && !Array.isArray(value)
      ? storedQuestions(workflow, value, [...parts, key]) : [];
  });
}

export function filledQuestions(workflow, record) {
  const fields = workflowQuestions(workflow, record, true)
    .map((question) => ({ ...question, value: getPath(record, question.path) }))
    .filter(({ value }) => hasFact(value));
  const paths = new Set(fields.map(({ path }) => path));
  const other = storedQuestions(workflow, record).filter(({ path }) => !paths.has(path));
  return [...fields, ...other.map((question) => ({ ...question, other: true }))];
}
