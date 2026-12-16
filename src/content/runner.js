(() => {
  const { workflow, fields, operator } = globalThis.BharDo;
  const { blank, elements, field, find, holds, humanDone, matchOption, setField, stamp, syncTrigger, waitFor } = fields;
  const { unknownFields, highlighter, focusForOperator, manualState } = operator;
  const { appliesTo } = globalThis.BharDo.optionTools;
  const steps = workflow.steps;
  const deadlines = [1200, 2800, 6500];
  const optionQuiet = 350;
  const fieldQuiet = 240;
  const messages = {
    FIELD_NOT_FOUND: "The field is missing.",
    FIELD_DISABLED: "The field is disabled.",
    OPTION_NOT_FOUND: "The required option is missing.",
    OPTION_AMBIGUOUS: "More than one option matched.",
    OPTIONS_NOT_LOADED: "The options did not load.",
    VALUE_NOT_KEPT: "The page did not keep the value.",
    BAD_DATA: "The field could not be filled safely."
  };
  const send = (type, run, extra) => chrome.runtime.sendMessage({
    channel: "bhardo-content", type, token: run?.runToken, index: run?.stepIndex, ...extra
  });

  function report(step, run, problem) {
    const instruction = problem.code === "BAD_DATA" ? "Correct the customer file before starting a new run."
      : "Fill it on the form or choose Continue.";
    return send("error", run, {
      code: problem.code,
      message: step.label + ". " + (problem.detail ?? messages[problem.code]) + " " + instruction,
      unknownFields: unknownFields()
    });
  }

  function resolveField(step, value, baseline) {
    const result = field(step, value);
    if (step.type !== "select" || !result.element) return result;
    const current = stamp(result.element);
    if (baseline && current === baseline.stamp) {
      return { ...result, code: "OPTIONS_NOT_LOADED" };
    }
    const option = matchOption(result.element.options, value, Boolean(step.options));
    if (result.code && !(step.dependsOn && option.code === "OPTIONS_NOT_LOADED")) return result;
    return { ...result, code: undefined, ...option };
  }

  function waitForField(step, value, baseline, signal, timeout) {
    let previous;
    let changedAt = performance.now();
    return waitFor(() => {
      const result = resolveField(step, value, baseline);
      const current = stamp(result.element);
      const now = performance.now();
      if (current !== previous) {
        previous = current;
        changedAt = now;
      }
      const ready = !result.code || result.code === "BAD_DATA" ||
        (["OPTION_NOT_FOUND", "OPTION_AMBIGUOUS"].includes(result.code) && now - changedAt >= optionQuiet);
      return { ...result, ready };
    }, { signal, timeout });
  }

  function baselinesFor(parent, run) {
    return Object.fromEntries(steps
      .filter((step) => dependency(step, run) === parent.id && run.values[step.id] !== undefined)
      .map((step) => [step.id, { stamp: stamp(find(step.target).element), page }]));
  }

  function dependency(step, run) {
    return typeof step.dependsOn === "object"
      ? step.dependsOn[run.branches["address.current.area"]]
      : step.dependsOn;
  }

  const page = crypto.randomUUID();
  let controller;
  let pump = Promise.resolve();
  let manual;

  async function reFire(step, run, signal) {
    const parent = steps.find(({ id }) => id === dependency(step, run));
    const value = run.values[parent.id];
    if (!await send("authorize", run)) return null;
    signal.throwIfAborted();
    const byHand = run.steps[parent.id].byHand;
    const parentResult = () => byHand ? field(parent, value) : resolveField(parent, value);
    const ready = (result) => !result.code && (byHand ? !blank(result.element) : holds(parent, result.element, value));
    let result = parentResult();
    if (!ready(result)) return run.baselines[step.id];

    const baselines = baselinesFor(parent, run);
    if (!await send("baseline", run, { baselines })) return null;
    signal.throwIfAborted();
    result = parentResult();
    if (ready(result)) setField(parent, result.element, value, result.option, true);
    return baselines[step.id];
  }

  async function settle(step, value, run, signal, timeout) {
    const end = performance.now() + timeout;
    for (;;) {
      const observed = await stableField(step, value, signal, Math.max(0, end - performance.now()));
      if (!observed.ready) return false;
      const requests = await send("requests", run);
      if (!requests || !requests.pending) return Boolean(requests);
      if (performance.now() >= end) return false;
    }
  }

  function stableField(step, value, signal, timeout) {
    let previous;
    let heldSince;
    return waitFor(() => {
      const result = field(step, value);
      const now = performance.now();
      const current = stamp(result.element);
      if (result.code || !holds(step, result.element, value)) {
        heldSince = undefined;
        return { ready: false };
      }
      if (heldSince === undefined || current !== previous) heldSince = now;
      previous = current;
      return { ready: now - heldSince >= fieldQuiet };
    }, { signal, timeout });
  }

  async function fill(step, run, signal) {
    const previousError = run.steps[step.id].errorCode;
    run = await send("begin", run);
    if (!run) return null;
    const value = run.values[step.id];
    const timeout = step.optional ? Math.min(500, deadlines[run.inCycle - 1]) : deadlines[run.inCycle - 1];
    let baseline = run.baselines[step.id];
    if (baseline?.page !== page) baseline = undefined;
    if (dependency(step, run) && previousError === "OPTIONS_NOT_LOADED" &&
        resolveField(step, value, baseline).code === "OPTIONS_NOT_LOADED") {
      baseline = await reFire(step, run, signal);
      if (baseline === null) return null;
      if (baseline?.page !== page) baseline = undefined;
    }

    const waited = await waitForField(step, value, baseline, signal, timeout);
    if (waited.code) {
      if (step.optional && waited.code === "FIELD_NOT_FOUND" && !waited.detail) return send("absent", run);
      if (!waited.ready && ["OPTION_NOT_FOUND", "OPTION_AMBIGUOUS"].includes(waited.code)) {
        return report(step, run, { code: "OPTIONS_NOT_LOADED" });
      }
      return report(step, run, waited);
    }
    if (!await send("authorize", run)) return null;
    signal.throwIfAborted();
    let result = resolveField(step, value, baseline);
    if (result.code) return report(step, run, result);

    if (!holds(step, result.element, value)) {
      const baselines = baselinesFor(step, run);
      if (Object.keys(baselines).length) {
        if (!await send("baseline", run, { baselines })) return null;
        signal.throwIfAborted();
        result = resolveField(step, value, baseline);
        if (result.code) return report(step, run, result);
      }
      setField(step, result.element, value, result.option);
    }

    if (!await settle(step, value, run, signal, timeout)) return report(step, run, { code: "VALUE_NOT_KEPT" });
    if (!await send("authorize", run)) return null;
    signal.throwIfAborted();
    result = resolveField(step, value, baseline);
    if (result.code || !holds(step, result.element, value)) return report(step, run, { code: "VALUE_NOT_KEPT" });
    if (step.type === "select") syncTrigger(result.element);
    return send("done", run);
  }

  function lostField(run) {
    return steps.slice(0, run.stepIndex).some((step) => {
      const completed = run.steps[step.id];
      if (step.type === "human" || completed.status !== "done" || (completed.byHand && !completed.hadValue)) return false;
      const present = elements(step).filter((element) => element.type !== "password" && "value" in element);
      return present.length > 0 && present.every((element) => {
        if (element.type !== "radio" || !element.name) return blank(element);
        return !Array.from(document.getElementsByName(element.name)).some((other) =>
          other.type === "radio" && other.form === element.form && other.checked);
      });
    });
  }

  function manualResult(step) {
    const current = manualState(step);
    const edited = manual?.id === step.id && current.value !== manual.value;
    return {
      branch: current.branch, hadValue: current.value !== undefined, edited,
      baselines: edited ? manual.baselines : {}
    };
  }

  async function waitForOperator(step, run, signal) {
    let offerFocus = step.focusOnWait && !run.steps[step.id].focusOffered;
    const highlight = highlighter(step, (element) => {
      if (!offerFocus || element.matches(":disabled") || element.readOnly) return;
      offerFocus = false;
      void send("focus-on-wait", run).then((allowed) => {
        if (allowed && !signal.aborted) focusForOperator(element);
      }).catch(() => {});
    });
    let reported = JSON.stringify(run.unknownFields);
    const scan = () => {
      highlight();
      const labels = unknownFields();
      const snapshot = JSON.stringify(labels);
      if (snapshot === reported) return;
      reported = snapshot;
      void send("unknown", run, { unknownFields: labels }).catch(() => {});
    };
    try {
      if (step.type === "human") {
        await waitFor(() => {
          scan();
          return { ready: step.doneWhen && humanDone(step.doneWhen) };
        }, { signal, sample: Infinity });
        if (!signal.aborted) return send("human-done", run);
      } else {
        let held;
        let heldSince = 0;
        manual = { id: step.id, value: manualState(step).value, baselines: baselinesFor(step, run) };
        await waitFor(() => {
          scan();
          const { value, focused } = manualState(step);
          if (value !== held) {
            held = value;
            heldSince = performance.now();
          }
          return { ready: value !== undefined && !focused && performance.now() - heldSince >= 2000 };
        }, { signal });
        if (!signal.aborted) return send("data-done", run, manualResult(step));
      }
      return null;
    } finally {
      manual = undefined;
      highlight(true);
    }
  }

  async function work(signal) {
    let run = await send("hello");
    if (run?.needsCheck) run = await send("checked", run, { reset: lostField(run) });
    while (run) {
      signal.throwIfAborted();
      if (run.awaitingReload) {
        await waitFor(() => ({ ready: false }), {
          signal, timeout: Math.max(0, run.reloadDeadline - Date.now()), sample: Infinity
        });
        run = await send("hello");
        continue;
      }
      const step = steps[run.stepIndex];
      if (run.status === "waiting-human" && step) {
        run = await waitForOperator(step, run, signal);
      } else if (run.status !== "running" || !step) {
        return;
      } else if (!appliesTo(step, (path) => run.branches[path])) {
        run = await send("absent", run);
      } else if (step.type === "human") {
        const present = !step.presentWhen || document.querySelector(step.presentWhen);
        run = await send(present ? "wait" : "absent", run, { unknownFields: unknownFields() });
      } else if (run.issues[step.id]?.code === "BAD_DATA") {
        run = await send("begin", run);
        if (run) run = await report(step, run, run.issues[step.id]);
      } else if (run.issues[step.id] || (run.values[step.id] === undefined && !step.optional)) {
        const issue = run.issues[step.id];
        run = await send("wait-field", run, {
          code: issue?.code,
          message: (issue?.message ?? step.label + " is missing.") + " Fill it on the form or choose Continue.",
          unknownFields: unknownFields()
        });
      } else if (run.values[step.id] === undefined) {
        run = await send("absent", run);
      } else {
        try {
          run = await fill(step, run, signal);
        } catch (error) {
          if (signal.aborted) throw error;
          run = await report(step, run, { code: "BAD_DATA" });
        }
      }
    }
  }

  function start() {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    pump = pump.then(() => { if (!signal.aborted) return work(signal); }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.channel === "bhardo-wake") start();
    if (message?.channel === "bhardo-probe") {
      respond(steps.some((step) => elements(step).length));
    }
    if (message?.channel === "bhardo-manual") {
      const step = steps.find(({ id }) => id === message.stepId);
      if (step && step.type !== "human") respond(manualResult(step));
    }
  });
  addEventListener("pagehide", () => controller?.abort());
  addEventListener("pageshow", (event) => { if (event.persisted) start(); });
  start();
})();
