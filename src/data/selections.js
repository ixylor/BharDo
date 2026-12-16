import "../workflows/options.js";
import { getPath } from "./validate.js";

const { bilingual, codePath, matchStored, normalText } = globalThis.BharDo.optionTools;
const below = {
  area: ["urbanType", "district", "tehsil", "block", "village", "townBody", "ward"],
  urbanType: ["district", "tehsil", "block", "village", "townBody", "ward"],
  district: ["tehsil", "block", "village", "townBody", "ward"],
  tehsil: ["block", "village", "townBody", "ward"],
  block: ["village"],
  sector: ["business"]
};

export function catalog(workflow, record, key) {
  if (key === "sector") return workflow.sectors;
  if (key !== "business") return undefined;
  const source = getPath(record, "forms." + workflow.id + ".sector");
  const code = getPath(record, codePath(workflow, "sector"));
  const matches = matchStored(workflow.sectors, source, code, true);
  return matches.length === 1 ? matches[0].businesses : [];
}

export function isResolved(workflow, question, record, options) {
  const answer = getPath(record, question.path);
  const code = getPath(record, codePath(workflow, question.list));
  if (!bilingual(answer) || typeof code !== "string" || !code) return false;
  return !options || options.some(({ hi, value }) => value === code && normalText(hi) === normalText(answer.hi));
}

export function put(object, [key, ...rest], value) {
  const updated = { ...object };
  if (!rest.length) {
    if (value === undefined) delete updated[key];
    else updated[key] = value;
    return updated;
  }
  const child = Object.hasOwn(object, key) && object[key] && typeof object[key] === "object" &&
    !Array.isArray(object[key]) ? object[key] : {};
  if (!Object.keys(child).length && value === undefined) return object;
  updated[key] = put(child, rest, value);
  return updated;
}

export function saveSelection(workflow, record, question, value, picked) {
  const key = question.list ?? question.validation.id;
  const before = getPath(record, question.path);
  const keyPath = codePath(workflow, key);
  const beforeCode = getPath(record, keyPath);
  const sameAnswer = picked
    ? (bilingual(before) && normalText(before.hi) === normalText(value.hi) && beforeCode === picked.code) ||
      (JSON.stringify(before) === JSON.stringify(picked.before) && picked.previous?.value === picked.code)
    : before === value;
  let next = put(record, question.path.split("."), value);
  if (question.list) next = put(next, keyPath.split("."), picked?.code);
  if (sameAnswer || !Object.hasOwn(below, key)) return next;
  for (const child of below[key]) {
    const step = workflow.steps.find(({ id }) => id === child);
    if (!step) continue;
    next = put(next, step.value.split("."), undefined);
    if (step.list) next = put(next, codePath(workflow, child).split("."), undefined);
  }
  return next;
}
