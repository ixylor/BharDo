import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { chromium } from "playwright";
import { fixtureServer } from "../fixtures/server.js";
import { declarationIds, path as formPath } from "../fixtures/form.js";
import { getWorkflow } from "../../src/workflows/index.js";

const workflow = await getWorkflow("cm-kamal");
const root = fileURLToPath(new URL("../../", import.meta.url));
const base = join(root, "test-results");
const fixture = fixtureServer();
let temp;
let context;
let worker;
let formOrigin;
let panelUrl;

before(async () => {
  await mkdir(base, { recursive: true });
  temp = await mkdtemp(join(base, "bhardo-"));
  const extension = join(temp, "extension");
  await mkdir(join(extension, "data"), { recursive: true });
  await cp(join(root, "src"), join(extension, "src"), { recursive: true });
  await cp(join(root, "data", "samples"), join(extension, "data", "samples"), { recursive: true });
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  manifest.host_permissions.push("http://localhost/*");
  manifest.content_scripts[0].matches.push("http://localhost" + formPath + "*");
  await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
  const wrong = JSON.parse(await readFile(join(extension, "data", "samples", "rural-form6.json"), "utf8"));
  wrong.address.current.district = "वाराणसी";
  await writeFile(join(extension, "data", "samples", "wrong-district.json"), JSON.stringify(wrong));
  const missing = JSON.parse(await readFile(join(extension, "data", "samples", "rural-epic.json"), "utf8"));
  delete missing.forms["cm-kamal"].sector;
  await writeFile(join(extension, "data", "samples", "missing-sector.json"), JSON.stringify(missing));
  const duplicate = JSON.parse(await readFile(join(extension, "data", "samples", "rural-epic.json"), "utf8"));
  Object.assign(duplicate.address.current, {
    district: "Bhadohi", tehsil: { hi: "भदोही", en: "Bhadohi" }, village: { hi: "रामपुर", en: "Rampur" }
  });
  // The district code is stale. The village code must disambiguate two identical Hindi labels.
  Object.assign(duplicate.forms["cm-kamal"].codes, { tehsil: "997", village: "V3" });
  await writeFile(join(extension, "data", "samples", "duplicate-village.json"), JSON.stringify(duplicate));
  const town = JSON.parse(await readFile(join(extension, "data", "samples", "urban.json"), "utf8"));
  Object.assign(town.address.current, { urbanType: "town", city: { hi: "नगर पंचायत देवगाँव", en: "Devgaon Town Council" } });
  delete town.address.current.ward;
  delete town.forms["cm-kamal"].codes.ward;
  town.forms["cm-kamal"].codes.townBody = "UL1";
  await writeFile(join(extension, "data", "samples", "urban-town.json"), JSON.stringify(town));
  await writeFile(join(extension, "data", "samples", "broken.json"), "{broken");

  await new Promise((resolve, reject) => {
    fixture.server.once("error", reject);
    fixture.server.listen(0, "127.0.0.1", resolve);
  });
  formOrigin = "http://localhost:" + fixture.server.address().port;
  context = await chromium.launchPersistentContext(join(temp, "profile"), {
    channel: "chromium",
    headless: true,
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension]
  });
  worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  panelUrl = new URL("/src/panel/panel.html", worker.url()).href;
});

after(async () => {
  try {
    await context?.close();
  } finally {
    if (fixture.server.listening) await new Promise((resolve) => fixture.server.close(resolve));
    if (temp && dirname(temp) === base) await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
  }
});

async function session(t, sid, failure = "", assisted = false) {
  fixture.configure(sid, failure);
  const form = await context.newPage();
  const panel = await context.newPage();
  const placeRequests = [];
  form.on("request", (request) => {
    if (new URL(request.url()).pathname.includes("/options/places/")) placeRequests.push(request.url());
  });
  t.after(async () => {
    await panel.close();
    await form.close();
  });
  const url = formOrigin + formPath + "?sid=" + sid + (assisted ? "&mode=anya" : "");
  await form.goto(url);
  await panel.goto(panelUrl);
  // The panel uses the active form tab. In headless Chromium its HTML can be tested in a separate tab.
  await form.bringToFront();
  const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url).id, url);
  await panel.locator('#record option[value="rural-epic"]').waitFor({ state: "attached" });
  assert.equal(await panel.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id), tabId);
  return { form, panel, tabId, sid, url, placeRequests };
}

async function waitRun({ panel, tabId }, status, id, { awaitingReload, timeout = 15000 } = {}) {
  const stepIndex = workflow.steps.findIndex((step) => step.id === id);
  return panel.evaluate(({ tabId, status, stepIndex, ids, awaitingReload, timeout }) => new Promise((resolve, reject) => {
    const key = "run:" + tabId;
    let observed;
    const timer = setTimeout(() => {
      cleanup();
      const at = ids[observed?.stepIndex];
      reject(new Error("Expected " + status + " at step " + stepIndex +
        ", found " + observed?.status + " at " + at + " (" + observed?.steps[at]?.errorCode + ")"));
    }, timeout);
    function cleanup() {
      clearTimeout(timer);
      chrome.storage.onChanged.removeListener(onChange);
    }
    function consider(run) {
      observed = run;
      if (run?.status === status && (stepIndex < 0 || run.stepIndex === stepIndex) &&
          (awaitingReload === undefined || run.awaitingReload === awaitingReload)) {
        cleanup();
        resolve(run);
      }
    }
    function onChange(changes, area) {
      if (area === "session" && changes[key]) consider(changes[key].newValue);
    }
    chrome.storage.onChanged.addListener(onChange);
    chrome.storage.session.get(key).then((data) => consider(data[key]), reject);
  }), { tabId, status, stepIndex, ids: workflow.steps.map(({ id }) => id), awaitingReload, timeout });
}

async function panelText({ panel }, text) {
  await panel.locator("#status").getByText(text, { exact: false }).waitFor();
}

async function startEpic(s, selected = "voter", record = "rural-epic") {
  const { panel, form } = s;
  await panel.locator("#record").selectOption(record);
  await panel.locator("fieldset legend").getByText("Choose the name to enter").waitFor();
  assert.equal(await panel.locator("#choices input:checked").count(), 0);
  assert.equal(await panel.getByRole("button", { name: "Start", exact: true }).isDisabled(), true);
  assert.equal(await form.locator("#MainContent_txtAadhaar").inputValue(), "");
  assert.match(await panel.locator("#customer").textContent(), /ending in 0001/);
  assert.equal((await panel.locator("body").textContent()).includes("000000000001"), false);
  await panel.locator('#choices input[value="' + selected + '"]').check();
  await panel.getByRole("button", { name: "Start", exact: true }).click();
}

async function otp(s) {
  const { form, panel } = s;
  const ready = await waitRun(s, "waiting-human", "aadhaar-otp");
  await panel.setViewportSize({ width: 360, height: 800 });
  assert.ok(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "a long record name must not widen the panel");
  assert.equal(ready.steps.aadhaar.status, "done");
  await panelText(s, "Have the applicant give consent");
  assert.equal(await form.locator("#MainContent_chkAadhaarConsent").isChecked(), false);
  assert.equal(await form.locator("#MainContent_txtAadhaar").inputValue(), ready.values.aadhaar);
  await form.locator("#MainContent_chkAadhaarConsent").check();
  const navigation = form.waitForNavigation({ waitUntil: "load" });
  await form.locator("#send-otp").click();
  await navigation;
  assert.equal(await form.locator("#MainContent_txtAadhaar").inputValue(), "");
  assert.equal(await form.locator("#MainContent_txtAadhaarOtp").inputValue(), "");
  await form.locator("#MainContent_txtAadhaarOtp").fill("123456");
  await waitRun(s, "waiting-human", "aadhaar-otp");
  assert.equal(await form.locator("#rblEpicAvailable_0").isChecked(), false);
  assert.equal(await form.locator("#rblEpicAvailable_1").isChecked(), false);
  await panel.getByRole("button", { name: "Continue", exact: true }).click();
  return ready;
}

async function verifyEpic(s) {
  const { form } = s;
  await waitRun(s, "waiting-human", "epic-verify");
  assert.equal(await form.locator("#voter-details input").count(), 0);
  assert.doesNotMatch(await s.panel.locator("#unknown").textContent(), /Neither/);
  await form.locator("#verify-epic").click();
  const run = await waitRun(s, "waiting-human", "voter-declaration");
  assert.equal(await form.locator("#MainContent_txtEpicBoothNo").inputValue(), run.values.booth ?? "");
  assert.equal(await form.locator("#MainContent_txtEpicVoterSerialNo").inputValue(), run.values.serial ?? "");
  const declaration = form.locator("#MainContent_chkEpicSelfDecl, #MainContent_chkEpicAsstDecl");
  assert.equal(await declaration.isChecked(), false);
  await declaration.check();
}

async function audit(s) {
  return s.form.evaluate((sid) => JSON.parse(sessionStorage.getItem("audit:" + sid) || "[]"), s.sid);
}

async function pickByHand({ form }, id, value) {
  await form.locator("#MainContent_" + id + " + .sd-trigger").click();
  await form.locator("#MainContent_" + id).selectOption(value);
  await form.locator("h1").click();
}

test("rural EPIC runs through every human pause and remembers the selected name after OTP reload", { timeout: 40000 }, async (t) => {
  const s = await session(t, "complete", "extra", true);
  const { form, panel } = s;
  await startEpic(s);
  await waitRun(s, "waiting-human", "helper");
  await panel.locator("#unknown").getByText("Extra details").waitFor();
  assert.doesNotMatch(await panel.locator("#unknown").textContent(), /Widget search|Disabled extra/);
  assert.equal(await form.locator("#MainContent_txtAsstAadhaar").inputValue(), "");
  await form.locator("#MainContent_txtAsstAadhaar").fill("000000000099");
  await form.locator("#helper-complete").click();
  await panel.getByRole("button", { name: "Continue", exact: true }).click();
  const beforeReload = await otp(s);
  await verifyEpic(s);
  const pause = await waitRun(s, "waiting-human", "declarations");
  assert.equal(pause.runToken, beforeReload.runToken);
  assert.equal(pause.choices.name, "voter");
  await panelText(s, "Pay particular attention to declaration 7");
  assert.equal(await form.locator("#MainContent_txtConfirmName").inputValue(), "");
  const progressLog = await audit(s);
  const updatedDistrict = progressLog.findIndex(({ kind, parent }) => kind === "replacement" && parent === "MainContent_ddlDistrict");
  const changedTehsil = progressLog.findIndex(({ kind, id }) => kind === "select" && id === "MainContent_ddlTehsil");
  assert.ok(updatedDistrict >= 0 && changedTehsil > updatedDistrict);
  assert.equal(progressLog[changedTehsil].value, "T1");
  assert.equal(await form.locator("#MainContent_ddlVillage").inputValue(), "V1");
  assert.equal(await form.locator("#MainContent_ddlDistrict + .sd-trigger").textContent(), "आगरा");
  for (const id of declarationIds) {
    const box = form.locator("#MainContent_" + id);
    assert.equal(await box.isChecked(), false);
    await box.check();
  }
  const finalPause = await waitRun(s, "waiting-human", "submit");
  assert.equal(finalPause.choices.name, "voter");
  assert.equal(await form.locator("#MainContent_txtConfirmName").inputValue(), "Seema Example");
  assert.equal(await form.locator("#MainContent_txtConfirmMobile").inputValue(), "6000000001");
  assert.equal(await form.locator("#MainContent_txtConfirmMobileReenter").inputValue(), "6000000001");
  assert.equal(await form.locator("#MainContent_txtAltMobile").inputValue(), "6000000002");
  assert.equal(await form.locator("#MainContent_txtAltMobileReenter").inputValue(), "6000000002");
  const captcha = form.locator("#MainContent_txtCaptcha");
  await form.locator("#MainContent_txtCaptcha.bhardo-waiting:focus").waitFor();
  assert.equal(await captcha.inputValue(), "");
  assert.ok(await captcha.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  }), "the captcha is in view");
  await panelText(s, "Type the captcha");
  const automated = (await audit(s)).filter((event) => ["protected", "button"].includes(event.kind) && !event.trusted);
  assert.deepEqual(automated, []);
  assert.deepEqual((await audit(s)).filter(({ kind }) => kind === "button").map(({ id }) => id),
    ["helper-complete", "send-otp", "verify-epic"]);
  // A page update may replace the captcha. The outline follows it while focus stays with the operator.
  const saveDraft = form.locator("#save-draft");
  await saveDraft.focus();
  await captcha.evaluate((element) => {
    const replacement = element.cloneNode();
    replacement.classList.remove("bhardo-waiting");
    element.replaceWith(replacement);
  });
  await form.locator("#MainContent_txtCaptcha.bhardo-waiting").waitFor();
  assert.equal(await saveDraft.evaluate((element) => element === document.activeElement), true);
  await captcha.fill("DEMO");
  await waitRun(s, "waiting-human", "submit");
  await form.locator("#submit").click();
  await panel.getByRole("button", { name: "Finish", exact: true }).click();
  const finished = await waitRun(s, "finished");
  const history = await worker.evaluate(async () => (await chrome.storage.local.get("history")).history);
  const entry = history.find(({ id }) => id === finished.id);
  assert.deepEqual(entry.choices, { name: "voter" });
  assert.doesNotMatch(JSON.stringify(entry), /Seema|000000000001|6000000001|आगरा/);
  assert.deepEqual(s.placeRequests, []);
});

test("one async failure falls back to a reload and resumes the interrupted step", { timeout: 35000 }, async (t) => {
  const s = await session(t, "once", "once");
  await startEpic(s, "aadhaar");
  await otp(s);
  await verifyEpic(s);
  const run = await waitRun(s, "waiting-human", "declarations");
  assert.equal(run.steps.district.attempts, 1);
  assert.equal(run.steps.district.status, "done");
  assert.equal(run.choices.name, "aadhaar");
  assert.equal(fixture.sessionFor(s.sid).fullPosts, 2);
  assert.equal(await s.form.locator("#MainContent_txtAadhaar").inputValue(), "");
});

test("Continue gets past an automatic pause when the page never shows the expected field", { timeout: 20000 }, async (t) => {
  const s = await session(t, "unexpected-page");
  await startEpic(s);
  await otp(s);
  await waitRun(s, "waiting-human", "epic-verify");
  await s.panel.getByRole("button", { name: "Continue", exact: true }).click();
  const run = await waitRun(s, "waiting-human", "voter-declaration");
  assert.equal(run.steps["epic-verify"].status, "done");
});

test("a failed captcha refresh does not prevent Continue at the OTP pause", { timeout: 15000 }, async (t) => {
  const s = await session(t, "captcha-refresh");
  await startEpic(s);
  await waitRun(s, "waiting-human", "aadhaar-otp");
  assert.equal(await s.form.evaluate(async () => (await fetch("/captcha-refresh", { method: "POST" })).status), 500);
  await otp(s);
  await waitRun(s, "waiting-human", "epic-verify");
});

test("a failed postback with no reload times out even if Chromium stops the worker", { timeout: 40000 }, async (t) => {
  const s = await session(t, "no-reload", "no-reload");
  await startEpic(s);
  await otp(s);
  await verifyEpic(s);
  await waitRun(s, "running", "district", { awaitingReload: true });
  const cdp = await context.newCDPSession(s.form);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  const failed = await waitRun(s, "server-error", "district", { timeout: 22000 });
  assert.equal(failed.steps.district.errorCode, "SERVER_ERROR");
  assert.equal(fixture.sessionFor(s.sid).fullPosts, 1);
  await cdp.detach();
});

test("a masked completed field on reload does not count as a lost session", { timeout: 20000 }, async (t) => {
  const s = await session(t, "masked", "masked");
  await startEpic(s);
  await otp(s);
  await verifyEpic(s);
  await waitRun(s, "waiting-human", "declarations");
  assert.equal(await s.form.locator("#txtEpic").inputValue(), "ZZZ•••••••");
});

test("persistent HTTP 500 holds progress and permits a restart on the reopened form", { timeout: 35000 }, async (t) => {
  const s = await session(t, "persistent", "persistent");
  await startEpic(s);
  await otp(s);
  await verifyEpic(s);
  const failed = await waitRun(s, "server-error", "district");
  assert.equal(failed.steps.area.status, "done");
  assert.equal(failed.steps.district.errorCode, "SERVER_ERROR");
  assert.equal(fixture.sessionFor(s.sid).fullPosts, 2);
  await panelText(s, "Reopen the form in this tab");
  fixture.configure(s.sid, "");
  await s.form.goto(s.url);
  await s.panel.getByRole("button", { name: "Start again from step 1" }).click();
  const restarted = await waitRun(s, "waiting-human", "aadhaar-otp");
  assert.notEqual(restarted.runToken, failed.runToken);
  assert.deepEqual(restarted.choices, failed.choices);
  assert.equal(await s.panel.locator("#choices input").count(), 0);
  assert.equal(restarted.steps.district.status, "pending");
});

test("a lost session stops on form-reset without re-entering completed fields", { timeout: 35000 }, async (t) => {
  const s = await session(t, "lost", "lost");
  await startEpic(s);
  await otp(s);
  await verifyEpic(s);
  const run = await waitRun(s, "form-reset", "district");
  assert.equal(run.steps.district.errorCode, "FORM_RESET");
  assert.equal(await s.form.locator("#MainContent_txtAadhaar").inputValue(), "");
  assert.equal(await s.form.locator("#rblEpicAvailable_0").isChecked(), false);
  await panelText(s, "A completed field lost its saved value");
});

test("agreeing names require no choice and a wrong district waits for a hand-picked option", { timeout: 35000 }, async (t) => {
  const s = await session(t, "wrong");
  const { panel, form } = s;
  await panel.locator("#record").selectOption("broken");
  await panel.getByText("Could not read this JSON file.", { exact: false }).waitFor();
  await panel.locator("#record").selectOption("wrong-district");
  assert.equal(await panel.locator("#choices input").count(), 0);
  await panel.getByRole("button", { name: "Start", exact: true }).click();
  await otp(s);
  await waitRun(s, "waiting-human", "form6-popup");
  assert.equal(await form.locator("#MainContent_txtEpicApprovalNo").inputValue(), "TEST0003");
  await form.locator("#form6-done").click();
  await panel.getByRole("button", { name: "Continue", exact: true }).click();
  const waiting = await waitRun(s, "waiting-human", "district");
  assert.equal(waiting.steps.district.attempts, 1);
  assert.equal(waiting.steps.district.errorCode, "OPTION_NOT_FOUND");
  assert.equal(waiting.choices.name, "aadhaar");
  assert.equal(fixture.sessionFor(s.sid).postbacks, 0);
  await form.locator("#MainContent_ddlDistrict + .sd-trigger.bhardo-waiting").waitFor();
  await pickByHand(s, "ddlDistrict", "D2");
  const resumed = await waitRun(s, "waiting-human", "declarations");
  assert.equal(resumed.steps.district.byHand, true);
  assert.equal(await form.locator("#MainContent_ddlDistrict").inputValue(), "D2");
});

test("missing dependent options pause after three attempts and Retry works without Aadhaar on the page", { timeout: 40000 }, async (t) => {
  const s = await session(t, "options", "options");
  await startEpic(s);
  await otp(s);
  await verifyEpic(s);
  const waiting = await waitRun(s, "waiting-human", "tehsil");
  assert.equal(waiting.steps.tehsil.attempts, 3);
  assert.equal(waiting.steps.tehsil.errorCode, "OPTIONS_NOT_LOADED");
  assert.equal(fixture.sessionFor(s.sid).postbacks, 3);
  await s.form.locator("#MainContent_txtAadhaar").evaluate((node) => node.remove());
  fixture.configure(s.sid, "");
  await s.panel.getByRole("button", { name: "Retry this step" }).click();
  const resumed = await waitRun(s, "waiting-human", "declarations");
  assert.equal(resumed.steps.tehsil.status, "done");
  assert.equal(resumed.steps.tehsil.attempts, 4);
});

test("a missing sector is listed before Start and a hand-picked sector is preserved", { timeout: 35000 }, async (t) => {
  const s = await session(t, "missing-sector");
  await s.panel.locator("#record").selectOption("missing-sector");
  await s.panel.locator("#checks").getByText("Sector is missing.", { exact: false }).waitFor();
  await s.panel.locator('#choices input[value="aadhaar"]').check();
  await s.panel.getByRole("button", { name: "Start", exact: true }).click();
  await otp(s);
  await verifyEpic(s);
  const waiting = await waitRun(s, "waiting-human", "sector");
  assert.equal(waiting.steps.sector.attempts, 0);
  await pickByHand(s, "ddlSector", "1");
  const resumed = await waitRun(s, "waiting-human", "declarations");
  assert.equal(resumed.steps.sector.byHand, true);
  assert.equal(await s.form.locator("#MainContent_ddlSector").inputValue(), "1");
  const changes = (await audit(s)).filter(({ kind, id }) => kind === "select" && id === "MainContent_ddlSector");
  assert.deepEqual(changes.map(({ value }) => value), ["1"]);
});

test("fills a duplicate village by its verified code and ignores a stale district code", { timeout: 35000 }, async (t) => {
  const s = await session(t, "duplicate");
  await startEpic(s, "voter", "duplicate-village");
  await otp(s);
  await verifyEpic(s);
  await waitRun(s, "waiting-human", "declarations");
  assert.equal(await s.form.locator("#MainContent_ddlDistrict").inputValue(), "198");
  assert.equal(await s.form.locator("#MainContent_ddlVillage").inputValue(), "V3");
  await s.panel.getByText("Rampur / रामपुर", { exact: true }).waitFor();
});

for (const [type, record, step, control, code] of [
  ["corporation", "urban", "ward", "ddlVillage", "WA1"],
  ["town", "urban-town", "townBody", "ddlBlock", "UL1"]
]) {
  test("fills the urban " + type + " route and reaches Finish", { timeout: 40000 }, async (t) => {
    const s = await session(t, "urban-" + type);
    const { panel, form } = s;
    await panel.locator("#record").selectOption(record);
    await panel.getByRole("button", { name: "Start", exact: true }).click();
    await otp(s);
    await verifyEpic(s);
    const paused = await waitRun(s, "waiting-human", "declarations");
    for (const id of ["urbanType", "district", "tehsil", step]) assert.equal(paused.steps[id].status, "done");
    for (const id of ["booth", "serial", "block", "village"]) assert.equal(paused.steps[id].status, "skipped");
    assert.equal(await form.locator("#MainContent_" + control).inputValue(), code);
    assert.equal(await form.locator("#MainContent_" + (control === "ddlBlock" ? "ddlVillage" : "ddlBlock")).count(), 0);
    for (const id of declarationIds) await form.locator("#MainContent_" + id).check();
    const name = form.locator("#MainContent_txtConfirmName");
    await name.focus();
    const finalPause = await waitRun(s, "waiting-human", "submit");
    assert.equal(finalPause.steps["alt-mobile"].status, "skipped");
    assert.equal(finalPause.steps["alt-again"].status, "skipped");
    await form.locator("#MainContent_txtCaptcha.bhardo-waiting").waitFor();
    await panel.waitForFunction(async (tabId) => {
      const key = "run:" + tabId;
      return (await chrome.storage.session.get(key))[key]?.steps.submit.focusOffered;
    }, s.tabId);
    assert.equal(await name.evaluate((element) => element === document.activeElement), true);
    assert.equal(await form.locator("#MainContent_txtCaptcha").inputValue(), "");
    await form.locator("#MainContent_txtCaptcha").fill("DEMO");
    await panel.getByRole("button", { name: "Finish", exact: true }).click();
    await waitRun(s, "finished");
  });
}
