import test from "node:test";
import assert from "node:assert/strict";
import {
  accepts, addToHistory, expireReload, historyEntry, newRun, operatorAction, pageResult, progress, requestFailed, withDocument
} from "../../src/lib/run-state.js";

const steps = [
  { id: "a", type: "text" },
  { id: "manual", type: "human", instruction: "Do the manual step." },
  { id: "auto", type: "human", instruction: "Tick a box.", mismatchInstruction: "Check both names.", doneWhen: {} },
  { id: "end", type: "human", instruction: "Review and submit.", terminal: true }
];
const workflow = { id: "fixture", steps };
const fake = {
  record: { name: "Secret Example", number: "000000000001" }, values: { a: "Secret field value" },
  choices: { name: "voter" }, nameMismatch: true, warnings: ["Secret warning"], enabledSteps: steps.map(({ id }) => id)
};
const run = () => newRun(workflow, "test-id", fake, "token-one", 10);
const action = (current, type) => operatorAction(current, workflow, type, "token-two", 50);
const event = (current, type, extra) => progress(current, steps[current.stepIndex], { type, ...extra }, 20);

test("field, manual pause, automatic pause and final human instructions are tracked", () => {
  let current = run();
  assert.equal(current.steps.a.status, "pending");
  current = event(current, "begin");
  assert.equal(current.steps.a.attempts, 1);
  assert.equal(event(current, "begin"), current);
  current = event(current, "done");
  assert.equal(current.steps.a.finishedAt, 20);
  current = event(current, "wait");
  assert.equal(current.status, "waiting-human");
  assert.equal(current.steps.manual.status, "waiting");
  assert.equal(event(current, "human-done"), current);
  current = action(current, "continue");
  assert.equal(current.stepIndex, 2);
  current = event(current, "wait");
  assert.equal(current.message, "Tick a box. Check both names.");
  assert.equal(action(current, "continue").stepIndex, 3, "Continue works even when the page never shows the expected sign");
  current = event(current, "human-done");
  current = event(current, "wait");
  assert.equal(current.steps.end.status, "waiting");
  assert.equal(current.status, "waiting-human");
  assert.equal(current.message, "Review and submit.");
  current = action(current, "continue");
  assert.equal(current.steps.end.status, "done");
  assert.equal(current.status, "finished");
  assert.equal(current.message, "Run finished.");
});

test("transient failures retry three times, permanent failures fail once and manual retry preserves attempts", () => {
  for (const code of ["FIELD_NOT_FOUND", "FIELD_DISABLED", "OPTIONS_NOT_LOADED", "VALUE_NOT_KEPT"]) {
    let current = run();
    for (let count = 1; count <= 3; count++) {
      current = event(event(current, "begin"), "error", { code, message: "Step error." });
      assert.equal(current.steps.a.attempts, count);
      assert.equal(current.status, count === 3 ? "waiting-human" : "running");
    }
    const retry = event(action(current, "retry"), "begin");
    assert.equal(retry.steps.a.attempts, 4);
    assert.equal(retry.inCycle, 1);
    assert.equal(retry.runToken, "token-two");
    const continued = action(current, "continue");
    assert.equal(continued.steps.a.byHand, true);
    assert.equal(continued.stepIndex, 1);
    const edited = operatorAction(current, workflow, "retry", "retry-token", 50, { edited: true, hadValue: true });
    assert.equal(edited.steps.a.byHand, true);
    assert.equal(edited.runToken, "retry-token");
  }
  for (const code of ["OPTION_NOT_FOUND", "OPTION_AMBIGUOUS", "BAD_DATA"]) {
    const failed = event(event(run(), "begin"), "error", { code, message: "Step error." });
    assert.equal(failed.status, code === "BAD_DATA" ? "failed" : "waiting-human");
    assert.equal(failed.steps.a.attempts, 1);
  }
});

test("a manual choice updates conditional steps while history only records that it was filled by hand", () => {
  const route = { id: "area", type: "radio", value: "address.current.area", options: { rural: [], urban: [] } };
  const localWorkflow = { id: "test", steps: [route] };
  const start = newRun(localWorkflow, "test", { ...fake, branches: { "address.current.area": null } }, "token", 0);
  const waiting = progress(start, route, { type: "wait-field", message: "Missing" }, 10);
  const done = progress(waiting, route, { type: "data-done", branch: "rural", hadValue: true }, 20);
  assert.equal(done.branches["address.current.area"], "rural");
  assert.equal(historyEntry(done).steps.area.byHand, true);
  assert.doesNotMatch(JSON.stringify(historyEntry(done)), /rural|hadValue/);
});

test("only the current token and document can report progress, and reloads keep the interrupted attempt", () => {
  let current = withDocument(run(), "document-one");
  assert.equal(accepts(current, "token-one", "document-one"), true);
  assert.equal(accepts(current, "token-two", "document-one"), false);
  assert.equal(accepts(current, "token-one", "document-two"), false);
  current = event(current, "begin");
  const resumed = withDocument(current, "document-two");
  assert.equal(accepts(resumed, "token-one", "document-one"), false);
  assert.equal(event(resumed, "begin").steps.a.attempts, 1);
  current = action(resumed, "stop");
  assert.equal(current.status, "stopped");
  assert.equal(accepts(current, "token-one", "document-two"), false);
  const restarted = action(current, "restart");
  assert.equal(restarted.stepIndex, 0);
  assert.deepEqual(restarted.choices, fake.choices);
  assert.deepEqual(restarted.values, fake.values);
  assert.equal(restarted.steps.a.attempts, 0);
});

test("recovering from reload distinguishes async failure, a server error and lost progress", () => {
  let current = withDocument(run(), "document-one");
  current = event(event(current, "begin"), "done");
  const pending = requestFailed(current, steps[1], "xmlhttprequest", "SERVER_ERROR", 30);
  assert.equal(pending.status, "running");
  assert.equal(pending.awaitingReload, true);
  assert.equal(expireReload(pending, steps[1], 15029), pending);
  assert.equal(expireReload(pending, steps[1], 15030).status, "server-error");
  const reloaded = withDocument(pending, "document-two");
  assert.equal(reloaded.awaitingReload, false);
  assert.equal(reloaded.needsCheck, true);
  assert.equal(pageResult(reloaded, steps[1], false, 40).status, "running");
  const lost = pageResult(reloaded, steps[1], true, 40);
  assert.equal(lost.status, "form-reset");
  assert.equal(lost.steps.manual.errorCode, "FORM_RESET");
  const failed = requestFailed(pending, steps[1], "main_frame", "NETWORK_ERROR", 30);
  assert.equal(failed.status, "server-error");
  assert.equal(failed.steps.manual.errorCode, "NETWORK_ERROR");
  assert.equal(failed.steps.a.status, "done");
  assert.equal(failed.stepIndex, 1);
});

test("history whitelists metadata and choice sources, keeps the newest 200 and deduplicates updates", () => {
  const current = event(event(run(), "begin"), "error", { code: "BAD_DATA", message: "Secret field value" });
  const entry = historyEntry(current);
  const stored = JSON.stringify(entry);
  for (const value of ["Secret", "000000000001", "token-one", "test-id", "voter"]) {
    assert.equal(stored.includes(value), ["token-one", "test-id", "voter"].includes(value));
  }
  assert.deepEqual(entry.steps.a, { status: "failed", attempts: 1, startedAt: 20, finishedAt: 20, errorCode: "BAD_DATA" });
  let history = Array.from({ length: 200 }, (_, index) => ({ id: String(index) }));
  history = addToHistory(history, current);
  assert.equal(history.length, 200);
  assert.equal(history[0].recordId, "test-id");
  assert.equal(history.at(-1).id, "198");
  assert.equal(addToHistory(history, current).filter(({ id }) => id === current.id).length, 1);
});
