import { getWorkflow, listWorkflows, workflowForPage } from "../workflows/index.js";
import { derive } from "../data/derive.js";
import { listRecords, getRecord } from "../data/source.js";
import { cleanValue, inspectRecord } from "../data/validate.js";
import { recoveryStatuses, retryable } from "../lib/run-state.js";

const byId = (id) => document.getElementById(id);
const picker = byId("record");
const primary = byId("primary");
const checks = byId("checks");
const choiceBox = byId("choices");
const stateLabels = {
  pending: "Pending", running: "Filling", waiting: "Waiting", done: "Done",
  skipped: "Skipped", failed: "Failed"
};
const runLabels = {
  running: "Filling", "waiting-human": "Your turn", failed: "Needs attention",
  "server-error": "Server error", "form-reset": "Form reset", stopped: "Stopped", finished: "Finished"
};
const sourceLabels = { profile: "Customer profile", aadhaar: "Aadhaar", voter: "Voter card" };

let tabId;
let workflow = (await listWorkflows())[0];
let onForm = false;
let run;
let records = [];
let history = [];
let selected = "";
let reads = 0;
let reloadTimer;
let busy = false;
let recordError = "";
let choiceRecord;
let prompts = [];
let answers = {};
let primaryAction;

function labelSource(source) {
  return sourceLabels[source] ?? source;
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

function setActionError(message) {
  const error = byId("action-error");
  error.textContent = message;
  error.hidden = !message;
}

function activeRun() {
  return run && !["finished", "stopped"].includes(run.status);
}

function outcome(id) {
  const last = history.find((item) => item.recordId === id && item.workflowId === workflow.id);
  if (!last) return "";
  const step = workflow.steps[last.stepIndex];
  const label = runLabels[last.status];
  const time = new Date(last.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return " · " + label + (step ? " at " + step.label : "") + ", " + time;
}

function renderPicker() {
  const options = [element("option", "Choose a record")];
  options[0].value = "";
  for (const item of records) {
    const name = item.record ? derive(item.record).derived.fullName : "";
    const title = [item.sample ? "Sample" : "", item.id, name ?? ""].filter(Boolean).join(" · ");
    const option = element("option", title + (item.error ? " · Unreadable" : outcome(item.id)));
    option.value = item.id;
    options.push(option);
  }
  picker.replaceChildren(...options);
  picker.value = activeRun() ? run.recordId : selected;
}

function renderPrompts(nextPrompts) {
  if (JSON.stringify(prompts) === JSON.stringify(nextPrompts)) return;
  prompts = nextPrompts;
  choiceBox.replaceChildren();
  for (const prompt of prompts) {
    const group = element("fieldset", "");
    group.append(element("legend", "Choose the " + (prompt.fact === "dob" ? "date of birth" : "name") + " to enter"));
    if (prompt.prefer) group.append(element("p",
      "This form asks for the " + labelSource(prompt.prefer) + " " + (prompt.fact === "dob" ? "date of birth." : "name."),
      "muted"));
    for (const option of prompt.groups) {
      const label = element("label", "");
      const radio = element("input", "");
      radio.type = "radio";
      radio.name = "choice-" + prompt.fact;
      radio.value = option.sources.includes(prompt.prefer) ? prompt.prefer : option.sources[0];
      radio.checked = radio.value === answers[prompt.fact];
      radio.addEventListener("change", () => {
        answers[prompt.fact] = radio.value;
        setActionError("");
        render();
      });
      label.append(radio, element("span", option.value + " (" + option.sources.map(labelSource).join(", ") + ")"));
      group.append(label);
    }
    choiceBox.append(group);
  }
}

function renderSteps(record) {
  const container = byId("steps");
  const blocks = [];
  let section;
  let list;
  for (const [index, step] of workflow.steps.entries()) {
    if (step.section !== section) {
      section = step.section;
      const block = element("section", "");
      list = element("ul", "");
      block.append(element("h2", section), list);
      blocks.push(block);
    }
    const row = element("li", "");
    const current = run?.steps[step.id];
    row.dataset.state = current?.status ?? "pending";
    let state = stateLabels[row.dataset.state];
    if (["failed", "waiting"].includes(current?.status) && current.errorCode) state += " · " + current.errorCode;
    if (current?.byHand) state += " by hand";
    if (run?.stepIndex === index && run.status !== "stopped") row.setAttribute("aria-current", "step");
    const label = element("span", step.label);
    if (step.list && record) {
      const { bilingual, placeOption } = globalThis.BharDo.optionTools;
      const raw = step.value.split(".").reduce((value, key) => value?.[key], record);
      const selected = bilingual(raw) ? raw : undefined;
      if (selected) label.append(element("small", selected.en + " / " + selected.hi, "option-label"));
      else if (typeof raw === "string" && raw.trim()) {
        const place = placeOption(raw);
        label.append(element("small", place.en === raw ? raw : place.en + " / " + raw, "option-label"));
      }
    }
    row.append(label, element("span", state, "state"));
    list.append(row);
  }
  container.replaceChildren(...blocks);
}

function render() {
  const active = activeRun();
  const item = records.find((entry) => entry.id === selected);
  const record = active ? run.record : item?.record;
  if (choiceRecord !== item?.record) {
    choiceRecord = item?.record;
    answers = {};
  }
  const inspection = !active && record ? inspectRecord(record, workflow, answers) : null;
  const promptList = !active && record ? inspectRecord(record, workflow).prompts : [];
  renderPrompts(promptList);
  const aadhaar = record?.documents?.aadhaar?.number;
  const masked = typeof aadhaar === "string" ? cleanValue(aadhaar, "aadhaar").match(/^\d{12}$/)?.[0].slice(-4) : "";
  byId("customer").textContent = masked ? "Aadhaar ending in " + masked : "";
  byId("customer").hidden = !masked;
  const errors = [recordError, item?.error, ...(inspection?.errors ?? [])].filter(Boolean);
  const warnings = active ? run.warnings : [
    ...(inspection?.missing ?? []), ...(inspection?.unavailable ?? []), ...(inspection?.warnings ?? [])
  ];
  const checkMessages = [
    ...errors.map((message) => element("p", (item ? item.id + ".json · " : "") + message, "error")),
    ...warnings.map((message) => element("p", ((active ? run.recordId : item?.id) ?? "") + ".json · " + message, "muted"))
  ];
  if (checks.textContent !== checkMessages.map((node) => node.textContent).join("")) checks.replaceChildren(...checkMessages);

  let title = "Choose a customer record";
  let instruction = "";
  const step = run && workflow.steps[run.stepIndex];
  if (run) {
    title = runLabels[run.status];
    if (step && !["stopped", "finished"].includes(run.status)) title += " · " + step.label;
    instruction = run.awaitingReload
      ? "Waiting for the form to reload after a failed request. Reopen it in this tab if it stays here."
      : run.message;
  } else if (item) {
    title = inspection?.prompts.length ? "Choose the details to enter" : "Ready to start";
  }
  if (!onForm && !instruction) instruction = "Open a supported application in the active tab.";
  const status = byId("status");
  if (status.textContent !== title + instruction) {
    status.replaceChildren(element("strong", title), ...(instruction ? [element("p", instruction)] : []));
  }
  const unknown = byId("unknown");
  const labels = run?.status === "waiting-human" ? run.unknownFields : [];
  const unexpected = labels.length ? "Other empty fields on the form" : "";
  if (unknown.textContent !== unexpected + labels.join("")) {
    const list = element("ul", "");
    list.append(...labels.map((label) => element("li", label)));
    unknown.replaceChildren(...(labels.length ? [element("p", unexpected), list] : []));
  }
  unknown.hidden = !labels.length;

  status.dataset.state = run?.status ?? "idle";

  const recovering = recoveryStatuses.has(run?.status);
  const retryWaiting = run?.status === "waiting-human" && step?.type !== "human" &&
    retryable.has(run.steps[step.id].errorCode);
  const available = onForm && !busy && !run?.needsCheck && !run?.awaitingReload;
  primaryAction = null;
  if (recovering) primaryAction = "retry";
  else if (run?.status === "waiting-human" && !run.awaitingReload) primaryAction = "continue";
  else if (!active) primaryAction = "start";
  primary.textContent = {
    start: run ? "Start a new run" : "Start", retry: "Retry this step", continue: step?.terminal ? "Finish" : "Continue"
  }[primaryAction] ?? "";
  primary.hidden = !primaryAction;
  primary.disabled = !available || (primaryAction === "start" &&
    (!inspection || errors.length > 0 || inspection.prompts.length > 0));
  byId("skip").hidden = !recovering;
  byId("skip").disabled = !available;
  byId("retry").hidden = !retryWaiting;
  byId("retry").disabled = !available;
  byId("restart").hidden = !(recovering || run?.status === "stopped");
  byId("restart").disabled = !available;
  byId("stop").hidden = !active;
  byId("stop").disabled = busy;
  picker.disabled = Boolean(active || busy);
  byId("refresh").disabled = busy;
  renderSteps(record);
}

async function action(type) {
  const target = tabId;
  busy = true;
  setActionError("");
  render();
  try {
    const message = { channel: "bhardo-panel", type, tabId: target, token: run?.runToken };
    if (type === "start") {
      const record = await getRecord(selected);
      const currentReview = inspectRecord(record, workflow);
      const previousReview = records.find((entry) => entry.id === selected)?.record;
      if (JSON.stringify(previousReview) !== JSON.stringify(record)) {
        await refreshRecords();
        setActionError("The record changed. Check its details before starting.");
        return;
      }
      if (currentReview.errors.length) {
        setActionError(selected + ".json · " + currentReview.errors.join(" "));
        return;
      }
      Object.assign(message, { record, recordId: selected, choices: answers });
    }
    if (target !== tabId) return;
    const response = await chrome.runtime.sendMessage(message);
    if (response?.error) setActionError(response.error);
    await refreshTab();
  } catch {
    setActionError("The action could not be completed. Refresh the records or check the form tab.");
  } finally {
    busy = false;
    render();
  }
}

async function refreshRecords() {
  try {
    const latest = await listRecords();
    const previous = new Map(records.map((item) => [item.id, item.record]));
    records = latest.map((item) => JSON.stringify(previous.get(item.id)) === JSON.stringify(item.record)
      ? { ...item, record: previous.get(item.id) } : item);
    if (!records.some(({ id }) => id === selected)) selected = "";
    recordError = "";
  } catch {
    recordError = "Could not read the customer records.";
  }
  renderPicker();
  render();
}

async function refreshTab() {
  const version = ++reads;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { history: latest = [] } = await chrome.storage.local.get("history");
  const key = "run:" + tab?.id;
  const snapshot = tab ? (await chrome.storage.session.get(key))[key] : undefined;
  const detected = await workflowForPage(tab?.url);
  const savedWorkflow = await getWorkflow(snapshot?.workflowId);
  const nextWorkflow = savedWorkflow ?? detected ?? (await listWorkflows())[0];
  if (version !== reads) return;
  tabId = tab?.id;
  if (workflow.id !== nextWorkflow.id) {
    choiceRecord = undefined;
    answers = {};
  }
  workflow = nextWorkflow;
  byId("workflow").textContent = workflow.label;
  onForm = detected?.id === workflow.id;
  run = savedWorkflow ? snapshot : undefined;
  clearTimeout(reloadTimer);
  if (run?.awaitingReload) {
    reloadTimer = setTimeout(() => {
      void chrome.runtime.sendMessage({ channel: "bhardo-panel", type: "check-reload", tabId: tab.id }).catch(() => {});
    }, Math.max(0, run.reloadDeadline - Date.now()));
  }
  history = latest;
  renderPicker();
  render();
}

byId("workflow").textContent = workflow.label;
picker.addEventListener("change", () => {
  selected = picker.value;
  setActionError("");
  render();
});
primary.addEventListener("click", () => { if (primaryAction) void action(primaryAction); });
for (const type of ["retry", "skip", "restart", "stop"]) byId(type).addEventListener("click", () => void action(type));
byId("refresh").addEventListener("click", () => {
  setActionError("");
  void refreshRecords();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === "session" && changes["run:" + tabId]) || (area === "local" && changes.history)) void refreshTab();
});
chrome.tabs.onActivated.addListener(() => void refreshTab());
chrome.tabs.onUpdated.addListener((id) => { if (id === tabId) void refreshTab(); });
addEventListener("focus", () => void refreshRecords());
void refreshRecords();
void refreshTab();
