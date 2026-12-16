import "./option-text.js";
import { getPath } from "./validate.js";

const { bilingual, codePath, normalText } = globalThis.BharDo.optionTools;

export function optionContext(workflow, record) {
  const current = record.address?.current;
  const route = current?.area === "rural" ? "rural" : current?.area === "urban" ? current.urbanType : undefined;
  const choices = {};
  const parentCodes = { route };
  for (const step of workflow.steps) {
    if (!step.list) continue;
    const code = getPath(record, codePath(workflow, step.list));
    const answer = getPath(record, step.value);
    if (bilingual(answer) && typeof code === "string" && code) {
      choices[step.list] = { code, hi: answer.hi, en: answer.en };
      parentCodes[step.list] = code;
    }
  }
  return { parentCodes, choices };
}

export function isResolved(workflow, question, record, options) {
  const answer = getPath(record, question.path);
  const code = getPath(record, codePath(workflow, question.list));
  if (!bilingual(answer) || typeof code !== "string" || !code) return false;
  return !options || options.some((option) => option.code === code && normalText(option.hi) === normalText(answer.hi));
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
      (JSON.stringify(before) === JSON.stringify(picked.before) && picked.previous?.code === picked.code)
    : before === value;
  let next = put(record, question.path.split("."), value);
  if (question.list) next = put(next, keyPath.split("."), picked?.code);
  if (sameAnswer || !Object.hasOwn(workflow.clears ?? {}, key)) return next;
  for (const child of workflow.clears[key]) {
    const step = workflow.steps.find(({ id }) => id === child);
    if (!step) continue;
    next = put(next, step.value.split("."), undefined);
    if (step.list) next = put(next, codePath(workflow, step.list).split("."), undefined);
  }
  return next;
}
