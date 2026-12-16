import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve, join } from "node:path";
import { dateParts, monthNumber, parseDate } from "../src/data/derive.js";
import { disagreements, getPath, inspectRecord } from "../src/data/validate.js";
import { filledQuestions, hasFact, missingQuestions, questionsFor, validateAnswer } from "../src/data/questions.js";
import { saveSelection } from "../src/data/selections.js";
import { listWorkflows } from "../src/workflows/index.js";
import { openOptions } from "../src/data/options.js";
import { optionPrompt } from "./customer-options.js";

const directory = resolve("data", "customer");
const workflows = await listWorkflows();
const { bilingual, cleanLabel, transliterate } = globalThis.BharDo.optionTools;
let showHindi = false;
const display = (text) => showHindi ? text : transliterate(text);
const write = (text = "") => stdout.write(display(text) + "\n");
const reservedId = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;
const validId = (id) => Boolean(id) && !/[<>:"/\\|?*\u0000-\u001f]/u.test(id) &&
  !/[. ]$/.test(id) && !reservedId.test(id);

class Interrupted extends Error {}

async function customerIds() {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.filter((item) => item.isFile() && item.name.endsWith(".json"))
      .map(({ name }) => name.slice(0, -5)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

// Removes stray line breaks and tabs that an earlier version saved inside picked options.
function tidy(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  if (bilingual(value)) return { ...value, hi: cleanLabel(value.hi), en: cleanLabel(value.en) };
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, tidy(child)]));
}

async function readRecord(id) {
  if (!validId(id)) return { error: "Use a customer id that is a valid file name." };
  let contents;
  try {
    contents = await readFile(join(directory, id + ".json"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return { record: {} };
    return { error: "Could not read " + id + ".json." };
  }
  try {
    const record = JSON.parse(contents.replace(/^\uFEFF/, ""));
    if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error();
    return { record };
  } catch {
    return { error: id + ".json is not a valid customer JSON object. Correct the file before editing it." };
  }
}

async function saveRecord(id, record) {
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, "." + id + "." + randomUUID() + ".tmp");
  try {
    await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
    await rename(temporary, join(directory, id + ".json"));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

function presentValue({ path, value, format }) {
  if (bilingual(value)) return showHindi ? value.en + " / " + value.hi : value.en;
  if (["documents.aadhaar.number", "documents.pan.number", "bank.accountNumber"].includes(path)) {
    const number = value.replace(/[\s-]/g, "");
    return number.length > 4 ? "•••• " + number.slice(-4) : "••••";
  }
  if (format === "dob") {
    const date = dateParts(value);
    return date ? [date.dd, date.mm, date.yy].join("/") : "Invalid date";
  }
  return value;
}

async function choose(ask, label, options, allowBlank = false) {
  for (const [index, option] of options.entries()) write("  " + (index + 1) + ". " + option.label);
  for (;;) {
    const answer = await ask(label + (allowBlank ? " (Enter to leave unchanged)" : ""));
    if (!answer && allowBlank) return undefined;
    const index = /^[1-9]\d*$/.test(answer) ? Number(answer) - 1 : -1;
    const option = options[index] ?? options.find((item) =>
      [item.id, item.label].some((name) => name?.toLowerCase() === answer.toLowerCase()));
    if (option) return option;
    write("Choose one of the listed items.");
  }
}

async function selectCustomer(ask) {
  const ids = await customerIds();
  write("  0. New customer");
  for (const [index, id] of ids.entries()) write("  " + (index + 1) + ". " + id);
  for (;;) {
    const answer = await ask("Customer (number, id, or new)");
    if (/^(0|new)$/i.test(answer)) {
      for (;;) {
        const id = await ask("New customer id");
        if (validId(id) && !ids.some((existing) => existing.toLowerCase() === id.toLowerCase())) return id;
        write("Choose an unused id that is a valid file name.");
      }
    }
    const numbered = /^[1-9]\d*$/.test(answer) && ids[Number(answer) - 1];
    if (numbered || ids.includes(answer)) return numbered || answer;
    write("Choose a listed customer or enter new.");
  }
}

async function dateAnswer(ask, question, editing) {
  const example = " (day month year, e.g. 2 Sep 1995)";
  for (;;) {
    const input = await ask(question.label + example + (editing ? " (Enter to leave unchanged)" :
      question.optional ? " (optional)" : ""));
    if (!input && (editing || question.optional)) return undefined;
    let date = parseDate(input);
    if (!date && monthNumber(input) && /[a-z]/i.test(input)) {
      const day = await ask("Day of the month");
      const year = await ask("Four-digit year");
      date = /^\d{1,2}$/.test(day) ? dateParts({ dd: day.padStart(2, "0"), mm: monthNumber(input), yy: year }) : undefined;
    } else if (!date && /^\d{1,2}$/.test(input)) {
      const month = await ask("Month (number or name)");
      const year = await ask("Four-digit year");
      date = dateParts({ dd: input.padStart(2, "0"), mm: monthNumber(month), yy: year });
    }
    if (date) return date;
    write("Enter a real date with a four-digit year.");
  }
}

async function answerQuestion(ask, question, editing = false) {
  if (question.format === "dob") return dateAnswer(ask, question, editing);
  if (question.options) {
    for (const [index, { text, aliases }] of question.options.entries()) {
      write("  " + (index + 1) + ". " + text + (aliases?.length ? " (" + aliases.join(", ") + ")" : ""));
    }
  }
  const hint = editing ? " (Enter to leave unchanged)" : question.defaultValue ? " (Enter for the main name)" :
    question.nextLabel ? " (optional, Enter for " + question.nextLabel + ")" :
      question.optional ? " (optional)" : "";
  const spelling = question.formSpelling ? " (spell it as on the form)" : "";
  for (;;) {
    const raw = await ask(question.label + spelling + hint);
    if (!raw && editing) return undefined;
    if (!raw && question.defaultValue) return question.defaultValue;
    if (!raw && question.optional) return undefined;
    const result = validateAnswer(question, raw);
    if (result.value !== undefined) return result.value;
    write(result.error);
  }
}

async function summary(id, workflow, record, picker) {
  const inspection = inspectRecord(record, workflow);
  const missing = missingQuestions(workflow, record);
  const unresolved = [];
  for (const step of workflow.steps) {
    if (!step.list) continue;
    for (const question of questionsFor(step, workflow, record)) {
      if (hasFact(getPath(record, question.path)) && !await picker.resolved(question, record, true)) {
        unresolved.push(question.label);
      }
    }
  }
  write(id + ".json · " + workflow.label);
  if (!missing.length && !unresolved.length && !inspection.errors.length && !inspection.unavailable.length &&
      !inspection.missing.length) {
    write("  No details missing.");
  } else {
    for (const question of missing) write("  Missing " + question.label + (question.optional ? " (optional)" : ""));
    if (!missing.length) for (const message of inspection.missing) write("  " + message);
    for (const label of unresolved) write("  " + label + " needs choosing from the list.");
  }
  for (const message of [...inspection.errors, ...inspection.unavailable, ...inspection.warnings]) write("  " + message);
  for (const { label, sources } of disagreements(record)) {
    write("  Sources disagree on " + label + " (" + sources.join(", ") + ").");
  }
}

async function checkAll() {
  const ids = await customerIds();
  if (!ids.length) write("No customer files.");
  for (const id of ids) {
    const { record, error } = await readRecord(id);
    if (error) write(error);
    else for (const workflow of workflows) await summary(id, workflow, record, optionPrompt(workflow, openOptions(workflow)));
  }
}

async function updateCustomer(ask, id, workflow, original, edit, refresh) {
  let record = tidy(original);
  if (JSON.stringify(record) !== JSON.stringify(original)) await saveRecord(id, record);
  const picker = optionPrompt(workflow, openOptions(workflow, { refresh }), ask, write, showHindi);
  const answer = async (question, editing = false) => question.list
    ? picker.answer(question, record, editing)
    : { value: await answerQuestion(ask, question, editing) };
  const save = async (question, result) => {
    if (result?.value === undefined) return;
    const latest = await readRecord(id);
    if (!latest.record) throw new Error();
    record = saveSelection(workflow, latest.record, question, result.value, result.picked);
    await saveRecord(id, record);
  };
  if (edit) {
    const fields = filledQuestions(workflow, record);
    if (!fields.length) {
      write("This file has no filled fields to edit.");
    } else {
      const selected = await choose(ask, "Field to edit", fields.map((question) => ({
        label: question.label + " · " + presentValue(question), question
      })), true);
      if (selected) await save(selected.question, await answer(selected.question, true));
    }
  } else {
    const asked = new Set();
    for (const step of workflow.steps) {
      for (;;) {
        let question;
        for (const item of questionsFor(step, workflow, record)) {
          if (asked.has(item.path)) continue;
          if (item.list ? !await picker.resolved(item, record) : !hasFact(getPath(record, item.path))) {
            question = item;
            break;
          }
        }
        if (!question) break;
        const result = await answer(question);
        asked.add(question.path);
        await save(question, result);
      }
    }
  }
  await summary(id, workflow, record, picker);
}

async function main(args) {
  const ids = args.filter((arg) => !arg.startsWith("--"));
  const flags = args.filter((arg) => arg.startsWith("--"));
  if (ids.length > 1 || flags.some((arg) => !["--edit", "--check", "--hindi", "--refresh"].includes(arg)) ||
      (flags.includes("--check") && (ids.length || flags.includes("--edit") || flags.includes("--refresh")))) {
    write("Usage: npm run customer -- [id] [--edit] [--hindi] [--refresh] or npm run customer -- --check");
    process.exitCode = 1;
    return;
  }
  showHindi = flags.includes("--hindi");
  if (flags.includes("--check")) return checkAll();

  // The iterator retains lines that arrive while an earlier answer is being written.
  const terminal = createInterface({
    input: stdin, output: stdout, terminal: Boolean(stdin.isTTY && stdout.isTTY), crlfDelay: Infinity
  });
  const lines = terminal[Symbol.asyncIterator]();
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    terminal.close();
  };
  terminal.on("SIGINT", interrupt);
  process.on("SIGINT", interrupt);
  const ask = async (label) => {
    stdout.write(display(label) + "\n> ");
    const line = await lines.next();
    if (!stdin.isTTY) stdout.write("\n");
    if (interrupted || line.done) throw new Interrupted();
    return line.value.trim();
  };
  try {
    const id = ids[0] ?? await selectCustomer(ask);
    const { record, error } = await readRecord(id);
    if (error) {
      write(error);
      process.exitCode = 1;
      return;
    }
    const workflow = ids.length && workflows.length === 1 ? workflows[0] :
      (await choose(ask, "Form", workflows.map((item) => ({ label: item.label, id: item.id, workflow: item })))).workflow;
    await updateCustomer(ask, id, workflow, record, flags.includes("--edit"), flags.includes("--refresh"));
  } finally {
    terminal.close();
    process.off("SIGINT", interrupt);
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof Interrupted) {
    write("Stopped. Earlier answers are saved.");
    process.exitCode = 130;
  } else {
    write("Could not read or save the customer file.");
    process.exitCode = 1;
  }
}
