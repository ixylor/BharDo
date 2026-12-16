import { getWorkflow, workflowForPage } from "./workflows/index.js";
import { inspectRecord } from "./data/validate.js";
import {
  accepts, addToHistory, expireReload, newRun, operatorAction, pageResult, progress,
  requestFailed, withDocument
} from "./lib/run-state.js";

const runKey = (tabId) => "run:" + tabId;

let queue = Promise.resolve();
function serial(task) {
  const next = queue.then(task);
  queue = next.catch(() => {});
  return next;
}

async function load(tabId) {
  const run = (await chrome.storage.session.get(runKey(tabId)))[runKey(tabId)];
  const workflow = await getWorkflow(run?.workflowId);
  const next = expireReload(run, workflow?.steps[run.stepIndex], Date.now());
  if (next !== run) {
    await save(tabId, next, run);
    wake(tabId);
  }
  return next;
}

async function save(tabId, run, previous, track = true) {
  if (run === previous) return;
  await chrome.storage.session.set({ [runKey(tabId)]: run });
  if (track) {
    const { history = [] } = await chrome.storage.local.get("history");
    await chrome.storage.local.set({ history: addToHistory(history, run) });
  }
}

function wake(tabId) {
  chrome.tabs.sendMessage(tabId, { channel: "bhardo-wake" }, { frameId: 0 }).catch(() => {});
}

function runnerView(run) {
  if (!run || ["stopped", "finished"].includes(run.status)) return null;
  const { workflowId, runToken, stepIndex, status, needsCheck, awaitingReload, reloadDeadline, inCycle,
    steps, values, baselines, branches, issues, unknownFields } = run;
  return { workflowId, runToken, stepIndex, status, needsCheck, awaitingReload, reloadDeadline, inCycle,
    steps, values, baselines, branches, issues, unknownFields };
}

async function fromContent(message, sender) {
  if (sender.frameId !== 0 || !sender.tab || !sender.documentId ||
      (sender.documentLifecycle && sender.documentLifecycle !== "active")) return null;
  const workflow = await workflowForPage(sender.url);
  if (!workflow) return null;
  const tabId = sender.tab.id;
  const run = await load(tabId);
  if (run?.workflowId !== workflow.id) return null;

  if (message.type === "hello") {
    const next = withDocument(run, sender.documentId);
    await save(tabId, next, run, false);
    return runnerView(next);
  }
  if (!accepts(run, message.token, sender.documentId) || run.awaitingReload ||
      run.stepIndex !== message.index) return null;

  const step = workflow.steps[run.stepIndex];
  if (!step) return null;
  if (message.type === "checked") {
    const next = pageResult(run, step, message.reset, Date.now());
    await save(tabId, next, run, next.status !== run.status);
    return runnerView(next);
  }
  if (run.needsCheck) return null;
  if (message.type === "focus-on-wait") {
    const state = run.steps[step.id];
    if (!step.focusOnWait || run.status !== "waiting-human" || state.focusOffered) return null;
    await save(tabId, { ...run, steps: { ...run.steps, [step.id]: { ...state, focusOffered: true } } }, run, false);
    return true;
  }
  if (message.type === "requests") return { pending: Object.keys(run.requests).length > 0 };
  if (message.type === "authorize" || message.type === "baseline") {
    if (run.status !== "running" || run.steps[step.id].status !== "running") return null;
    if (message.type === "baseline") {
      const next = { ...run, baselines: { ...run.baselines, ...message.baselines } };
      await save(tabId, next, run, false);
    }
    return true;
  }
  const next = progress(run, step, message, Date.now());
  await save(tabId, next, run, message.type !== "unknown");
  return runnerView(next);
}

async function fromPanel(message) {
  const tabId = message.tabId;
  if (!Number.isInteger(tabId)) return { error: "Open a supported form in a tab first." };
  const current = await load(tabId);
  if (message.type === "check-reload") return { ok: true };
  const workflow = await (message.type === "stop"
    ? getWorkflow(current?.workflowId)
    : workflowForPage((await chrome.tabs.get(tabId)).url));
  if (!workflow || (message.type !== "start" && current?.workflowId !== workflow.id)) {
    return { error: "Open the form for this run in this tab first." };
  }
  const token = crypto.randomUUID();
  const now = Date.now();
  if (["retry", "skip", "restart"].includes(message.type)) {
    const ready = await chrome.tabs.sendMessage(tabId, { channel: "bhardo-probe" }, { frameId: 0 }).catch(() => false);
    if (!ready) return { error: "Reopen the form in this tab before choosing how to recover." };
  }
  let next;
  if (message.type === "start") {
    if (current && !["stopped", "finished"].includes(current.status)) {
      return { error: "Stop the current run before choosing another record." };
    }
    const prepared = inspectRecord(message.record, workflow, message.choices);
    if (prepared.errors.length || prepared.prompts.length) {
      return { error: prepared.errors.join(" ") || "Choose a source for each fact first." };
    }
    next = newRun(workflow, message.recordId, prepared, token, now);
  } else if (current) {
    if (message.token !== current.runToken) return { error: "The run changed. Check its current status." };
    const step = workflow.steps[current.stepIndex];
    const manual = ["continue", "retry"].includes(message.type) && step?.type !== "human" && current.status === "waiting-human"
      ? await chrome.tabs.sendMessage(tabId, { channel: "bhardo-manual", stepId: step.id }, { frameId: 0 }).catch(() => null)
      : undefined;
    next = operatorAction(current, workflow, message.type, token, now, manual);
  }
  if (!next || next === current) return { error: "That action is unavailable for the current step." };
  await save(tabId, next, current);
  wake(tabId);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!["bhardo-content", "bhardo-panel"].includes(message?.channel)) return;
  if (message.channel === "bhardo-panel" && sender.url !== chrome.runtime.getURL("src/panel/panel.html")) return;
  serial(() => message.channel === "bhardo-content" ? fromContent(message, sender) : fromPanel(message))
    .then(respond, () => respond(message.channel === "bhardo-panel" ? { error: "BharDo could not save the run. Try again." } : null));
  return true;
});

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(async () => {
    const run = await load(tabId);
    const workflow = await getWorkflow(run?.workflowId);
    if (workflow && !["finished", "stopped"].includes(run.status)) {
      const next = operatorAction(run, workflow, "stop", crypto.randomUUID(), Date.now());
      await save(tabId, next, run);
    }
    await chrome.storage.session.remove(runKey(tabId));
  }).catch(() => {});
});

const requestFilter = {
  urls: chrome.runtime.getManifest().host_permissions,
  types: ["main_frame", "xmlhttprequest"]
};

const asyncFilter = { ...requestFilter, types: ["xmlhttprequest"] };

function isPostback(details) {
  return details.type === "xmlhttprequest" && details.method === "POST";
}

function trackRequest(details, active) {
  if (!isPostback(details) || details.tabId < 0 || details.frameId !== 0 || !details.documentId) return;
  serial(async () => {
    const workflow = await workflowForPage(details.url);
    if (!workflow) return;
    const run = await load(details.tabId);
    if (run?.workflowId !== workflow.id || run.documentId !== details.documentId ||
        (active && !["running", "waiting-human"].includes(run.status))) return;
    const requests = { ...run.requests };
    if (active) requests[details.requestId] = true;
    else if (Object.hasOwn(requests, details.requestId)) delete requests[details.requestId];
    else return;
    await save(details.tabId, { ...run, requests }, run, false);
  }).catch(() => {});
}

chrome.webRequest.onBeforeRequest.addListener((details) => trackRequest(details, true), asyncFilter);
chrome.webRequest.onBeforeRedirect.addListener((details) => trackRequest(details, false), asyncFilter);
chrome.webRequest.onCompleted.addListener((details) => trackRequest(details, false), asyncFilter);

function onFailure(details, code) {
  if (details.tabId < 0 || details.frameId !== 0) return;
  if (details.type === "xmlhttprequest" && !isPostback(details)) return;
  serial(async () => {
    const detected = await workflowForPage(details.url);
    if (details.type === "xmlhttprequest" && !detected) return;
    const run = await load(details.tabId);
    if (!run || details.timeStamp < run.startedAt ||
        (details.type === "xmlhttprequest" && details.documentId && details.documentId !== run.documentId)) return;
    if (detected && detected.id !== run.workflowId) return;
    const workflow = await getWorkflow(run.workflowId);
    const step = workflow?.steps[run.stepIndex];
    if (!step) return;
    const next = requestFailed(run, step, details.type, code, Date.now());
    await save(details.tabId, next, run, next.status !== run.status);
    if (next !== run) wake(details.tabId);
  }).catch(() => {});
}

chrome.webRequest.onResponseStarted.addListener((details) => {
  if (details.statusCode === 429 || details.statusCode >= 500) onFailure(details, "SERVER_ERROR");
}, requestFilter);

chrome.webRequest.onErrorOccurred.addListener((details) => {
  if (details.error !== "net::ERR_ABORTED") onFailure(details, "NETWORK_ERROR");
  if (details.type === "xmlhttprequest") trackRequest(details, false);
}, requestFilter);
