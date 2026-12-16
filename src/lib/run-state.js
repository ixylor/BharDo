export const retryable = new Set(["FIELD_NOT_FOUND", "FIELD_DISABLED", "OPTIONS_NOT_LOADED", "VALUE_NOT_KEPT"]);
export const recoveryStatuses = new Set(["failed", "server-error", "form-reset"]);

export const stepState = () => ({
  status: "pending", attempts: 0, startedAt: null, finishedAt: null, errorCode: null, message: ""
});

export function newRun(workflow, recordId, prepared, runToken, now) {
  return {
    id: runToken, runToken, workflowId: workflow.id, recordId,
    record: prepared.record, values: prepared.values, choices: prepared.choices,
    nameMismatch: prepared.nameMismatch, warnings: prepared.warnings,
    branches: prepared.originalBranches ?? prepared.branches ?? {},
    originalBranches: prepared.originalBranches ?? prepared.branches ?? {},
    issues: prepared.issues ?? {}, unknownFields: [],
    stepIndex: 0, status: "running", message: "", startedAt: now, updatedAt: now,
    steps: Object.fromEntries(workflow.steps.map(({ id }) => [id, stepState()])),
    inCycle: 0, documentId: null, needsCheck: false, awaitingReload: false, reloadDeadline: null,
    reloadError: null, baselines: {}, requests: {}
  };
}

export function withDocument(run, documentId) {
  if (run.documentId === documentId || ["stopped", "finished"].includes(run.status)) return run;
  return {
    ...run, documentId, needsCheck: run.stepIndex > 0, awaitingReload: false, reloadDeadline: null,
    reloadError: null, requests: {}
  };
}

export function accepts(run, runToken, documentId) {
  return Boolean(run && run.runToken === runToken && run.documentId === documentId);
}

function update(run, step, patch, now, runPatch = {}) {
  return {
    ...run, ...runPatch, updatedAt: now,
    steps: { ...run.steps, [step.id]: { ...run.steps[step.id], ...patch } }
  };
}

function advance(run, step, status, now, terminal = false, byHand = {}) {
  return update(run, step, { status, finishedAt: now, errorCode: null, message: "", ...byHand }, now, {
    stepIndex: run.stepIndex + 1, inCycle: 0, status: terminal ? "finished" : "running",
    message: terminal ? "Run finished." : "", unknownFields: []
  });
}

function manualDone(run, step, event, now) {
  const selectsBranch = step.type === "radio" && Object.hasOwn(run.branches, step.value) &&
    Object.hasOwn(step.options, event?.branch);
  return advance({
    ...run,
    branches: selectsBranch ? { ...run.branches, [step.value]: event.branch } : run.branches,
    baselines: { ...run.baselines, ...event?.baselines }
  }, step, "done", now, false, { byHand: true, hadValue: Boolean(event?.hadValue) });
}

function wait(run, step, event, now) {
  return update(run, step, {
    status: "waiting", startedAt: run.steps[step.id].startedAt ?? now,
    errorCode: event.code ?? null, message: event.message
  }, now, { status: "waiting-human", message: event.message, unknownFields: event.unknownFields ?? [] });
}

export function progress(run, step, event, now) {
  const state = run.steps[step.id];
  if (event.type === "human-done") {
    return run.status === "waiting-human" && step.doneWhen ? advance(run, step, "done", now) : run;
  }
  if (event.type === "data-done" && run.status === "waiting-human" && step.type !== "human") {
    return manualDone(run, step, event, now);
  }
  if (event.type === "unknown" && run.status === "waiting-human") {
    return { ...run, unknownFields: event.unknownFields };
  }
  if (run.status !== "running") return run;

  switch (event.type) {
    case "begin":
      if (state.status === "running") return run;
      return update(run, step, {
        status: "running", attempts: state.attempts + 1, startedAt: state.startedAt ?? now,
        errorCode: null, message: ""
      }, now, { inCycle: run.inCycle + 1, message: "" });
    case "absent":
      return advance(run, step, "skipped", now);
    case "done":
      return state.status === "running" ? advance(run, step, "done", now) : run;
    case "wait":
      if (step.type !== "human") return run;
      return wait(run, step, {
        ...event,
        message: [step.instruction, run.nameMismatch && step.mismatchInstruction].filter(Boolean).join(" ")
      }, now);
    case "wait-field":
      return step.type !== "human" ? wait(run, step, event, now) : run;
    case "error": {
      if (state.status !== "running") return run;
      const retry = retryable.has(event.code) && run.inCycle < 3;
      if (!retry && event.code !== "BAD_DATA") return wait(run, step, event, now);
      return update(run, step, {
        status: retry ? "pending" : "failed",
        errorCode: event.code, message: event.message, finishedAt: retry ? null : now
      }, now, { status: retry ? "running" : "failed", message: retry ? "" : event.message });
    }
    default:
      return run;
  }
}

export function pageResult(run, step, reset, now) {
  if (!run.needsCheck) return run;
  if (!reset) return { ...run, needsCheck: false };
  const message = "A completed field lost its saved value. Check the form before choosing how to recover.";
  return interrupt({ ...run, needsCheck: false }, step, "form-reset", "FORM_RESET", message, now);
}

function interrupt(run, step, status, code, message, now) {
  return update(run, step, {
    status: "failed", finishedAt: now, errorCode: code, message
  }, now, { status, message, awaitingReload: false, reloadDeadline: null, reloadError: null });
}

export function requestFailed(run, step, scope, code, now) {
  if (!["running", "waiting-human", "failed"].includes(run.status)) return run;
  if (scope === "xmlhttprequest") {
    return ["running", "waiting-human"].includes(run.status) && !run.awaitingReload
      ? { ...run, awaitingReload: true, reloadDeadline: now + 15000, reloadError: code, updatedAt: now }
      : run;
  }
  return interrupt(run, step, "server-error", code,
    "The form page failed to load. Reopen the form in this tab, then choose how to recover.", now);
}

export function expireReload(run, step, now) {
  if (!run?.awaitingReload || !step || now < run.reloadDeadline) return run;
  return interrupt(run, step, "server-error", run.reloadError,
    "A form request failed and the page did not reload. Reopen the form in this tab, then choose how to recover.", now);
}

export function operatorAction(run, workflow, action, token, now, manual) {
  const step = workflow.steps[run.stepIndex];
  if (action === "stop" && !["finished", "stopped"].includes(run.status)) {
    return {
      ...run, runToken: token, status: "stopped", updatedAt: now,
      awaitingReload: false, reloadDeadline: null, reloadError: null,
      message: "Run stopped. Choose Start again to reuse this record."
    };
  }
  if (action === "continue" && run.status === "waiting-human" &&
      !run.needsCheck && !run.awaitingReload) {
    return step.type === "human" ? advance(run, step, "done", now, step.terminal) : manualDone(run, step, manual, now);
  }
  if (action === "restart" && run.status !== "running") {
    return newRun(workflow, run.recordId, run, token, now);
  }
  const retryWaiting = action === "retry" && run.status === "waiting-human" &&
    step?.type !== "human" && retryable.has(run.steps[step.id].errorCode);
  if ((!recoveryStatuses.has(run.status) && !retryWaiting) || !step) return run;
  if (retryWaiting && manual?.edited && manual.hadValue) {
    return manualDone({ ...run, runToken: token }, step, manual, now);
  }

  const resume = { ...run, runToken: token, needsCheck: false, awaitingReload: false, inCycle: 0 };
  if (action === "skip") return advance(resume, step, "skipped", now);
  if (action === "retry") {
    return update(resume, step, {
      status: "pending", finishedAt: null
    }, now, { status: "running", message: "", unknownFields: [] });
  }
  return run;
}

export function historyEntry(run) {
  return {
    id: run.id, recordId: run.recordId, workflowId: run.workflowId, status: run.status,
    stepIndex: run.stepIndex, startedAt: run.startedAt, updatedAt: run.updatedAt,
    choices: { ...run.choices },
    steps: Object.fromEntries(Object.entries(run.steps).map(([id, step]) => [id, {
      status: step.status, attempts: step.attempts,
      startedAt: step.startedAt, finishedAt: step.finishedAt, errorCode: step.errorCode,
      ...(step.byHand ? { byHand: true } : {})
    }]))
  };
}

export function addToHistory(history, run) {
  return [historyEntry(run), ...history.filter(({ id }) => id !== run.id)].slice(0, 200);
}
