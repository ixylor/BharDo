import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureServer } from "../fixtures/server.js";
import { filledQuestions } from "../../src/data/questions.js";
import { getWorkflow } from "../../src/workflows/index.js";
import { readForm } from "../../src/workflows/cm-kamal/public-options.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workflow = await getWorkflow("cm-kamal");

test("the public form parser ignores disabled controls, placeholders and unrelated hidden fields", () => {
  const { hidden, lists } = readForm(`<form><input value="next&amp;page" name="__VIEWSTATE" type="hidden">
    <input type="hidden" name="customer" value="private">
    <fieldset disabled><select name="ctl00$MainContent$ddlBlock"><option value="1">नमूना</option></select></fieldset>
    <select name="ctl00$MainContent$ddlDistrict"><option value="0">--कोई एक चयन करे--</option>
      <optgroup disabled><option value="1">आगरा</option></optgroup><option value="198">भदोही</option></select></form>`);
  assert.deepEqual([...hidden], [["__VIEWSTATE", "next&page"]]);
  assert.deepEqual([...lists.keys()], ["ctl00$MainContent$ddlDistrict"]);
  assert.deepEqual(lists.values().next().value.map(({ en }) => en), ["Bhadohi"]);
});

async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(), "bhardo-customer-"));
  await cp(join(root, "src"), join(cwd, "src"), {
    recursive: true, filter: (path) => basename(path) !== "places"
  });
  const script = join(cwd, "scripts", "customer.js");
  await mkdir(dirname(script), { recursive: true });
  for (const file of ["customer.js", "customer-options.js"]) {
    await cp(join(root, "scripts", file), join(cwd, "scripts", file));
  }
  await writeFile(join(cwd, "package.json"), '{"type":"module"}');
  const fixture = fixtureServer();
  await new Promise((resolve) => fixture.server.listen(0, "127.0.0.1", resolve));
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }));
  t.after(() => new Promise((resolve) => fixture.server.close(resolve)));
  const file = (id) => join(cwd, "data", "customer", id + ".json");
  return {
    cwd, file, fixture,
    async run(args, lines = [], executable = script) {
      const child = spawn(process.execPath, [executable, ...args], {
        cwd, windowsHide: true, stdio: "pipe", timeout: 20000,
        env: {
          ...process.env, NODE_TEST_CONTEXT: "child",
          BHARDO_TEST_FORM_URL: "http://127.0.0.1:" + fixture.server.address().port + workflow.path
        }
      });
      let output = "";
      let errors = "";
      child.stdout.setEncoding("utf8").on("data", (text) => { output += text; });
      child.stderr.setEncoding("utf8").on("data", (text) => { errors += text; });
      child.stdin.end(lines.length ? lines.join("\n") + "\n" : "");
      const status = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      assert.equal(errors, "");
      return { status, output, prompts: output.split("\n").filter((line) => line.startsWith("> ")).length };
    },
    async store(id, record) {
      await mkdir(dirname(file(id)), { recursive: true });
      await writeFile(file(id), typeof record === "string" ? record : JSON.stringify(record), "utf8");
    },
    async read(id) {
      return JSON.parse(await readFile(file(id), "utf8"));
    }
  };
}

async function fullRecord() {
  const record = JSON.parse(await readFile(join(root, "data", "samples", "rural-epic.json"), "utf8"));
  record.name.middleName = "Demo";
  return record;
}

async function workflowCopy(s, extraStep) {
  const definition = join(s.cwd, "src", "workflows", "cm-kamal", "workflow.js");
  const code = await readFile(definition, "utf8");
  await writeFile(definition, code.replace('      human("submit"', extraStep + ',\n      human("submit"'));
  return join(s.cwd, "scripts", "customer.js");
}

test("creates a new rural EPIC record from piped input and stores canonical Hindi selections", async (t) => {
  const s = await workspace(t);
  const result = await s.run([], [
    "new", "demo-rural", "1", "0000 0000-0001", "ZZZ0000001", "12", "34",
    "1", "Unknown district", "Lucknow", "1", "1", "1",
    "2", "obc", "3", "mobile phone servicing", "1", "Sima", "Devi", "Example", "", "Seema Devi Example",
    "6000000001", "6000000002"
  ]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /^Customer .*\n> \n[\s\S]*New customer id\n> \n  1\. CM-KAMAL application \(\d+ details needed\)\nForm\n> /m);
  assert.match(result.output, /^Aadhaar\n\[1 of (\d+)\]\nAadhaar number\n> /m);
  assert.match(result.output, /^Voter\n\[2 of \d+\]\nEPIC number/m);
  const totals = [...result.output.matchAll(/^\[\d+ of (\d+)\]$/gm)].map(([, total]) => Number(total));
  assert.ok(totals[2] > totals[0], "the EPIC answer opens the booth and serial questions");
  assert.match(result.output, /^Address\n\[5 of \d+\]/m);
  assert.match(result.output, /Choose one of the displayed numbers/);
  assert.match(result.output, /Mobile phone servicing/);
  assert.match(result.output, /Sources disagree on name/);
  assert.doesNotMatch(result.output, /000000000001|Form-6 number\n> /);
  const record = await s.read("demo-rural");
  assert.equal(record.address.current.district.hi, "लखनऊ");
  assert.equal(record.address.current.tehsil.hi, "नमूना तहसील");
  assert.equal(record.address.current.block.hi, "नमूना ब्लॉक");
  assert.equal(record.address.current.village.hi, "फ़र्ज़ी गाँव");
  assert.doesNotMatch(result.output, /\p{Script=Devanagari}/u);
  assert.deepEqual(record.name, { firstName: "Sima", middleName: "Devi", lastName: "Example" });
  assert.equal(record.documents.aadhaar.name, "Sima Devi Example");
  assert.equal(record.documents.aadhaar.number, "000000000001");
  assert.equal(record.documents.voter.name, "Seema Devi Example");
  assert.equal(record.documents.voter.form6Number, undefined);
  assert.equal(record.forms["cm-kamal"].sector.en, "Services and technical trades");
  assert.equal(record.forms["cm-kamal"].business.en, "Mobile phone servicing");
  const requests = s.fixture.publicRequests;
  assert.deepEqual(requests.map(({ method }) => method), ["GET", "POST", "POST", "POST"]);
  const publicFields = /^(?:__(?:VIEWSTATE|EVENTVALIDATION|EVENTTARGET|EVENTARGUMENT)|ctl00\$MainContent\$(?:rblEpicAvailable|area|urbanType|ddlDistrict|ddlTehsil|ddlBlock|ddlVillage))$/;
  for (const [index, request] of requests.entries()) {
    assert.ok(Object.keys(request.fields).every((name) => publicFields.test(name)));
    assert.doesNotMatch(JSON.stringify(request.fields), /000000000001|ZZZ0000001|6000000001|Sima|Example/);
    if (index) {
      assert.match(request.contentType, /^application\/x-www-form-urlencoded/);
      assert.ok(request.at - requests[index - 1].at >= 295, "space requests at least 300 ms apart");
    }
  }
  assert.equal(requests[1].fields.__VIEWSTATE, "ticket&0");
});

test("an existing name and DOB are kept, and the urban Form-6 branch asks only for the remaining facts", async (t) => {
  const s = await workspace(t);
  const original = { name: { firstName: "Tara", middleName: "Demo", lastName: "Example" }, dob: { dd: "02", mm: "Sep", yy: "1995" } };
  await s.store("1", original);
  const result = await s.run(["1", "--form", "cm-kamal"], [
    "000000000003", "", "TEST-0003", "urban", "town", "आगरा", "1", "1", "widowed", "ews",
    "कृषि", "1", "", "", "", "6000000003", ""
  ]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Form-6 number/);
  assert.doesNotMatch(result.output, /^(First name|Middle name|Last name|Date of birth|Block|Village|EPIC booth)/m);
  const record = await s.read("1");
  assert.deepEqual(record.name, original.name);
  assert.deepEqual(record.dob, original.dob);
  assert.equal(record.address.current.urbanType, "town");
  assert.equal(record.address.current.district.en, "Agra");
  assert.equal(record.address.current.city.hi, "नगर पंचायत देवगाँव");
  assert.equal(record.address.current.ward, undefined);
  const eventTargets = s.fixture.publicRequests.slice(1).map(({ fields }) => fields.__EVENTTARGET);
  assert.deepEqual(eventTargets, ["rbUrban", "rbNagarPalika", "ddlDistrict", "ddlTehsil"].map((id) => "ctl00$MainContent$" + id));
  assert.deepEqual(record.documents.voter, { form6Number: "TEST0003", name: "Tara Demo Example" });
  assert.equal(record.contact.mobile, "6000000003");
  assert.equal(record.contact.alternateMobile, undefined);
  const offeredAgain = await s.run(["1", "--form", "cm-kamal"], [""]);
  assert.equal(offeredAgain.status, 0, offeredAgain.output);
  assert.equal(offeredAgain.prompts, 1);
  assert.match(offeredAgain.output, /Alternate mobile \(optional\)/);
  assert.equal((await s.read("1")).contact.alternateMobile, undefined);
});

test("the only form is offered for a complete file even when a customer id is given", async (t) => {
  const s = await workspace(t);
  const record = await fullRecord();
  await s.store("complete", record);
  const before = await stat(s.file("complete"));
  const interrupted = await s.run(["complete"]);
  assert.equal(interrupted.status, 130, interrupted.output);
  assert.equal(interrupted.prompts, 1);
  const result = await s.run(["complete"], ["1"]);
  assert.equal(result.status, 0, result.output);
  assert.equal(result.prompts, 1);
  assert.match(result.output, /1\. CM-KAMAL application \(0 details needed\)\nForm\n> /);
  assert.match(result.output, /CM-KAMAL application · Customer complete · 0 details needed \(0 required, 0 optional\)/);
  assert.match(result.output, /No details missing/);
  assert.equal((await stat(s.file("complete"))).mtimeMs, before.mtimeMs);

  const changed = await workflowCopy(s,
    '      field("text", "religion", "Religion", "Details", "religion", target("txtReligion"))');
  const update = await s.run(["complete", "--form", "cm-kamal"], ["Test answer"], changed);
  assert.equal(update.status, 0, update.output);
  assert.equal(update.prompts, 1);
  assert.match(update.output, /1 detail needed \(1 required, 0 optional\)\nDetails\n\[1 of 1\]/);
  assert.match(update.output, /^Religion$/m);
  assert.deepEqual(await s.read("complete"), { ...record, religion: "Test answer" });
});

test("the script accepts the documented date inputs, rejects short years and impossible dates, and saves strict parts", async (t) => {
  const s = await workspace(t);
  const changed = await workflowCopy(s,
    '      field("text", "birth-date", "Date of birth", "Details", "derived.dobIso", target("txtDob"))');
  const expected = { dd: "02", mm: "09", yy: "1995" };
  const cases = [
    ["2 Sep 1995"], ["02/09/1995"], ["2-9-1995"], ["2 September 1995"], ["September", "2", "1995"],
    ["2", "September", "1995"], ["2 Sep 95", "31 Feb 1995", "2 Sep 1995"]
  ];
  for (const [index, input] of cases.entries()) {
    const id = "date-" + index;
    await s.store(id, await fullRecord());
    const result = await s.run([id, "--form", "cm-kamal"], input, changed);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual((await s.read(id)).dob, expected);
    if (index === cases.length - 1) {
      assert.equal((result.output.match(/Enter a real date with a four-digit year/g) ?? []).length, 2);
    }
  }
});

test("ending piped input mid-interview preserves earlier answers and leaves no temporary file", async (t) => {
  const s = await workspace(t);
  const interrupted = await s.run(["partial", "--form", "cm-kamal"], ["000000000003", "ZZZ0000001"]);
  assert.equal(interrupted.status, 130, interrupted.output);
  assert.match(interrupted.output, /Earlier answers are saved/);
  assert.deepEqual(await s.read("partial"), {
    documents: { aadhaar: { number: "000000000003" }, voter: { epicNumber: "ZZZ0000001" } }
  });
  assert.deepEqual(await readdir(dirname(s.file("partial"))), ["partial.json"]);
  const resumed = await s.run(["partial", "--form", "cm-kamal"]);
  assert.equal(resumed.status, 130, resumed.output);
  assert.match(resumed.output, /^EPIC booth number/m);
  assert.doesNotMatch(resumed.output, /^Aadhaar number$|^EPIC number/m);
});

test("editing masks identity and bank numbers, updates a chosen fact, and keeps unknown values", async (t) => {
  const s = await workspace(t);
  const original = {
    documents: { pan: { number: "ZZZZZ0000Z" }, aadhaar: { number: "000000000003" } },
    bank: { accountNumber: "000000111222" },
    extra: { count: 42, flags: [true, false], text: "kept" }
  };
  await s.store("edited", original);
  const result = await s.run(["edited", "--edit"], ["1", "1", "0000 0000 0004"]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Aadhaar number · •••• 0003/);
  assert.match(result.output, /PAN number · •••• 000Z/);
  assert.match(result.output, /Bank account number · •••• 1222/);
  assert.match(result.output, /Form\n> \n[\s\S]*1\. Aadhaar number · •••• 0003\nOther details\n  2\. PAN number/);
  assert.doesNotMatch(result.output, /00000000000[34]|ZZZZZ0000Z|000000111222/);
  original.documents.aadhaar.number = "000000000004";
  assert.deepEqual(await s.read("edited"), original);
});

test("invalid JSON is left untouched and --check reports missing and disagreeing facts without writing", async (t) => {
  const s = await workspace(t);
  await s.store("broken", "{ malformed");
  const record = await fullRecord();
  delete record.forms["cm-kamal"].sector;
  record.dob = { dd: "02", mm: "Sep", yy: "1995" };
  record.documents.aadhaar.dob = { dd: "03", mm: "09", yy: "1995" };
  await s.store("missing", record);
  const bad = await s.run(["broken"]);
  assert.equal(bad.status, 1);
  assert.match(bad.output, /broken\.json is not a valid customer JSON object/);
  const before = await Promise.all(["broken", "missing"].map(async (id) => ({
    text: await readFile(s.file(id), "utf8"), mtime: (await stat(s.file(id))).mtimeMs
  })));
  const report = await s.run(["--check"]);
  assert.equal(report.status, 0, report.output);
  assert.equal(report.prompts, 0);
  assert.match(report.output, /Missing Sector/);
  assert.match(report.output, /Sources disagree on date of birth/);
  assert.match(report.output, /broken\.json is not a valid customer JSON object/);
  const after = await Promise.all(["broken", "missing"].map(async (id) => ({
    text: await readFile(s.file(id), "utf8"), mtime: (await stat(s.file(id))).mtimeMs
  })));
  assert.deepEqual(after, before);
});

test("line breaks saved inside picked options are cleaned without asking again", async (t) => {
  const s = await workspace(t);
  const clean = await fullRecord();
  const dirty = structuredClone(clean);
  dirty.extra = { kept: "as is\n" };
  dirty.address.current.village.hi += "\r\n\t\t";
  dirty.address.current.village.en += "\r\n\t\t";
  await s.store("dirty", dirty);
  await s.run(["dirty", "--form", "cm-kamal"], ["", "", ""]);
  const saved = await s.read("dirty");
  assert.deepEqual(saved.address, clean.address);
  assert.equal(saved.extra.kept, "as is\n");
});

test("repairs three obvious legacy locations and NA with three confirmations and a business pick", async (t) => {
  const s = await workspace(t);
  const initial = await fullRecord();
  Object.assign(initial.address.current, { district: "Bhadohi", tehsil: "Bhadohi", village: "Surhan" });
  initial.forms["cm-kamal"].business = "NA";
  await s.store("legacy", initial);
  const before = await readFile(s.file("legacy"), "utf8");
  const report = await s.run(["--check"]);
  assert.match(report.output, /District needs choosing from the list/);
  assert.match(report.output, /Tehsil needs choosing from the list/);
  assert.match(report.output, /Village needs choosing from the list/);
  assert.match(report.output, /Business needs choosing from the list/);
  assert.equal(await readFile(s.file("legacy"), "utf8"), before);
  assert.equal(s.fixture.publicRequests.length, 0);
  const repaired = await s.run(["legacy", "--form", "cm-kamal"], ["", "", "", "mobile phone servicing", "1"]);
  assert.equal(repaired.status, 0, repaired.output);
  assert.equal((repaired.output.match(/use this\? \(Enter for yes\)/g) ?? []).length, 3);
  assert.equal(repaired.prompts, 5);
  assert.doesNotMatch(repaired.output, /\p{Script=Devanagari}/u);
  const record = await s.read("legacy");
  assert.deepEqual(record.address.current.district, { hi: "भदोही", en: "Bhadohi" });
  assert.deepEqual(record.address.current.tehsil, { hi: "भदोही", en: "Bhadohi" });
  assert.deepEqual(record.address.current.village, { hi: "सुरहन", en: "Surhan" });
  assert.equal(record.forms["cm-kamal"].codes.village, "V1");
  assert.equal(record.forms["cm-kamal"].business.en, "Mobile phone servicing");

  const count = s.fixture.publicRequests.length;
  s.fixture.setPublicFailure(true);
  const withoutVillage = structuredClone(record);
  delete withoutVillage.address.current.village;
  delete withoutVillage.forms["cm-kamal"].codes.village;
  await s.store("page", withoutVillage);
  const paged = await s.run(["page", "--form", "cm-kamal"], ["", "N", "P", "", "Surahan", "1"]);
  assert.equal(paged.status, 0, paged.output);
  assert.match(paged.output, /Some choices share a name/);
  assert.match(paged.output, /Rampur \(code V2\)/);
  assert.match(paged.output, /Rampur \(code V3\)/);
  assert.match(paged.output, /N for next/);
  assert.match(paged.output, /P for previous/);
  assert.equal((await s.read("page")).address.current.village.en, "Surhan");
  assert.equal(s.fixture.publicRequests.length, count);

  await s.store("hindi", withoutVillage);
  const hindi = await s.run(["hindi", "--form", "cm-kamal", "--hindi"], ["सुरहन", "1"]);
  assert.equal(hindi.status, 0, hindi.output);
  assert.match(hindi.output, /Surhan \/ सुरहन/);
  assert.equal(s.fixture.publicRequests.length, count);

  for (const name of await readdir(join(s.cwd, "data", "cache"))) {
    const file = join(s.cwd, "data", "cache", name);
    const old = JSON.parse(await readFile(file, "utf8"));
    old.time -= 31 * 24 * 60 * 60 * 1000;
    await writeFile(file, JSON.stringify(old));
  }
  await s.store("expired", withoutVillage);
  const offline = await s.run(["expired", "--form", "cm-kamal"], ["Temporary village"]);
  assert.equal(offline.status, 0, offline.output);
  assert.match(offline.output, /public option list is unavailable/);
  assert.match(offline.output, /Village needs choosing from the list/);
  assert.equal(s.fixture.publicRequests.length, count + 2);
  assert.equal((await s.read("expired")).address.current.village, "Temporary village");
  assert.equal((await s.read("expired")).forms["cm-kamal"].codes.village, undefined);
  const retry = s.fixture.publicRequests.slice(-2);
  assert.ok(retry[1].at - retry[0].at >= 295);

  s.fixture.setPublicFailure(false);
  const editIndex = filledQuestions(workflow, record).findIndex(({ list }) => list === "district") + 1;
  const changed = await s.run(["legacy", "--form", "cm-kamal", "--edit"], [String(editIndex), "1"]);
  assert.equal(changed.status, 0, changed.output);
  const changedRecord = await s.read("legacy");
  assert.equal(changedRecord.address.current.district.en, "Agra");
  assert.equal(changedRecord.forms["cm-kamal"].codes.district, "D1");
  for (const key of ["tehsil", "block", "village"]) {
    assert.equal(changedRecord.address.current[key], undefined);
    assert.equal(changedRecord.forms["cm-kamal"].codes[key], undefined);
  }
  assert.equal(changedRecord.forms["cm-kamal"].business.en, "Mobile phone servicing");
});

test("the public client fetches corporation wards and refuses a customer value disguised as an option code", async (t) => {
  const s = await workspace(t);
  const record = JSON.parse(await readFile(join(root, "data", "samples", "urban.json"), "utf8"));
  record.name.middleName = "Demo";
  Object.assign(record.documents.voter, { boothNumber: "12", serialNumber: "34" });
  record.contact = { alternateMobile: "6000000005" };
  delete record.address.current.ward;
  delete record.forms["cm-kamal"].codes.ward;
  await s.store("corporation", record);
  const picked = await s.run(["corporation", "--form", "cm-kamal"], ["1"]);
  assert.equal(picked.status, 0, picked.output);
  assert.equal((await s.read("corporation")).forms["cm-kamal"].codes.ward, "WA1");
  const publicPrefix = "ctl00$MainContent$";
  assert.deepEqual(s.fixture.publicRequests.slice(1).map(({ fields }) => fields.__EVENTTARGET),
    ["rbUrban", "rbNagarNigam", "ddlDistrict", "ddlTehsil"].map((field) => publicPrefix + field));
  const count = s.fixture.publicRequests.length;
  record.forms["cm-kamal"].codes.district = "000000000004";
  await s.store("invalid-code", record);
  const blockedCode = await s.run(["invalid-code", "--form", "cm-kamal"], ["No verified ward"]);
  assert.equal(blockedCode.status, 0, blockedCode.output);
  assert.doesNotMatch(JSON.stringify(s.fixture.publicRequests.slice(count)), /000000000004/);
  assert.equal((await s.read("invalid-code")).forms["cm-kamal"].codes.ward, undefined);
});

test("a hung public request times out and the interview retries it once", async (t) => {
  const s = await workspace(t);
  const record = await fullRecord();
  delete record.address.current.district;
  for (const key of ["tehsil", "block", "village"]) delete record.address.current[key];
  await s.store("retry", record);
  s.fixture.setPublicFailure("timeout-once");
  const chosen = await s.run(["retry", "--form", "cm-kamal"], ["1", "1", "1", "1"]);
  assert.equal(chosen.status, 0, chosen.output);
  assert.equal((await s.read("retry")).address.current.district.en, "Agra");
  const log = s.fixture.publicRequests;
  assert.deepEqual(log.map(({ method }) => method), ["GET", "GET", "POST", "POST", "POST"]);
  assert.ok(log[1].at - log[0].at >= 4900);
});

test("the interview uses bundled, cached, live and typed options in order and refresh bypasses stored lists", async (t) => {
  const s = await workspace(t);
  const options = join(s.cwd, "src", "workflows", "cm-kamal", "options", "sectors.json");
  const bundled = JSON.stringify({ sectors: [{ code: "99", hi: "नमूना", en: "Bundled sector" }] });
  await writeFile(options, bundled);
  const record = await fullRecord();
  const editIndex = filledQuestions(workflow, record).findIndex(({ list }) => list === "sector") + 1;
  const edit = async (id, pick, flags = []) => {
    await s.store(id, record);
    const result = await s.run([id, "--form", "cm-kamal", "--edit", ...flags], [String(editIndex), pick]);
    assert.equal(result.status, 0, result.output);
    return { result, form: (await s.read(id)).forms["cm-kamal"] };
  };
  assert.equal((await edit("bundled", "1")).form.codes.sector, "99");
  assert.equal(s.fixture.publicRequests.length, 0);

  const fresh = await edit("live", "1", ["--refresh"]);
  assert.equal(fresh.form.codes.sector, "1");
  assert.equal(fresh.form.sector.hi, "कृषि");
  assert.equal(s.fixture.publicRequests.length, 1);
  assert.equal(await readFile(options, "utf8"), bundled);
  assert.equal((await readdir(join(s.cwd, "data", "cache"))).length, 1);
  assert.equal((await edit("bundled-again", "1")).form.codes.sector, "99");
  assert.equal(s.fixture.publicRequests.length, 1);

  await writeFile(options, '{"sectors":[]}');
  s.fixture.setPublicFailure(true);
  assert.equal((await edit("cached", "1")).form.codes.sector, "1");
  assert.equal(s.fixture.publicRequests.length, 1);
  const typed = await edit("typed", "Temporary sector", ["--refresh"]);
  assert.equal(typed.form.sector, "Temporary sector");
  assert.equal(typed.form.codes.sector, undefined);
  assert.equal(s.fixture.publicRequests.length, 3);

  const cache = join(s.cwd, "data", "cache");
  const [saved] = await readdir(cache);
  await writeFile(join(cache, saved), JSON.stringify({ time: Date.now(), options: [] }));
  s.fixture.setPublicFailure(false);
  assert.equal((await edit("empty-stored-lists", "1")).form.codes.sector, "1");
  assert.equal(s.fixture.publicRequests.length, 4);
});

test("a bundled district and its tehsils are picked without a public request or reading another district", async (t) => {
  const s = await workspace(t);
  const places = "src/workflows/cm-kamal/options/places";
  const target = join(s.cwd, places);
  await mkdir(join(target, "rural"), { recursive: true });
  await cp(join(root, places, "index.json"), join(target, "index.json"));
  await cp(join(root, places, "rural", "198.json"), join(target, "rural", "198.json"));
  await writeFile(join(target, "rural", "160.json"), "invalid JSON");
  const record = await fullRecord();
  delete record.address.current.district;
  delete record.address.current.tehsil;
  await s.store("bundled-district", record);
  const picked = await s.run(["bundled-district", "--form", "cm-kamal"], ["Bhadohi", "1", "Bhadohi", "Abhauli", "Surahan", "1"]);
  assert.equal(picked.status, 0, picked.output);
  const { address, forms } = await s.read("bundled-district");
  assert.deepEqual(address.current.district, { hi: "भदोही", en: "Bhadohi" });
  assert.deepEqual(address.current.tehsil, { hi: "भदोही", en: "Bhadohi" });
  assert.deepEqual(address.current.village, { hi: "सुरहन", en: "Surhan" });
  assert.equal(forms["cm-kamal"].codes.district, "198");
  assert.equal(s.fixture.publicRequests.length, 0);
});

test("a saved public address cache from before the move still works", async (t) => {
  const s = await workspace(t);
  const record = await fullRecord();
  const { district, tehsil, block } = record.forms["cm-kamal"].codes;
  const current = record.address.current;
  const previousKey = [[["area", "rbRural", null], ["district", district, current.district.hi],
    ["tehsil", tehsil, current.tehsil.hi], ["block", block, current.block.hi]], "village"];
  const hash = createHash("sha256").update(JSON.stringify(previousKey)).digest("hex");
  const cache = join(s.cwd, "data", "cache");
  await mkdir(cache, { recursive: true });
  await writeFile(join(cache, hash + ".json"), JSON.stringify({
    time: Date.now(), options: [{ value: "DEMO", hi: "नमूना", en: "Demo" }]
  }));
  delete current.village;
  delete record.forms["cm-kamal"].codes.village;
  await s.store("old-cache", record);
  const picked = await s.run(["old-cache", "--form", "cm-kamal"], ["1"]);
  assert.equal(picked.status, 0, picked.output);
  assert.equal((await s.read("old-cache")).forms["cm-kamal"].codes.village, "DEMO");
  assert.equal(s.fixture.publicRequests.length, 0);
});

test("two forms ask different questions for the same customer and reuse a shared answer", async (t) => {
  const s = await workspace(t);
  const workflows = join(s.cwd, "src", "workflows");
  const tiny = join(workflows, "tiny");
  await mkdir(join(tiny, "options", "places"), { recursive: true });
  await writeFile(join(tiny, "form.json"), JSON.stringify({
    id: "tiny", label: "Tiny application", address: "https://example.test/tiny", factsChecked: "2026-12-16"
  }));
  await writeFile(join(tiny, "workflow.js"), `
    globalThis.BharDo.workflows.tiny = { id: "tiny", steps: [{
      id: "district", type: "select", label: "Tiny district", list: "district",
      section: "Address", value: "address.current.district", target: ["#tiny-district"]
    }, {
      id: "sector", type: "select", label: "Tiny sector", list: "sector",
        section: "Details", value: "forms.tiny.sector", target: ["#tiny-sector"]
    }, {
      id: "occupation", type: "text", label: "Tiny occupation", section: "Details",
      value: "occupation", target: ["#tiny-occupation"]
    }] };
  `);
  await writeFile(join(tiny, "options", "sectors.json"), JSON.stringify({
    sectors: [{ code: "01", hi: "नमूना", en: "Tiny sector option" }],
    businesses: { "01": [{ code: "01", hi: "नमूना काम", en: "Tiny business option" }] }
  }));
  await writeFile(join(tiny, "options", "places", "index.json"), JSON.stringify({
    rural: [{ code: "AG", hi: "आगरा", en: "Agra" }]
  }));
  const registry = join(workflows, "index.js");
  const source = await readFile(registry, "utf8");
  await writeFile(registry, source.replace('const formIds = ["cm-kamal"];',
    'import "./tiny/workflow.js";\n\nconst formIds = ["cm-kamal", "tiny"];'));
  await workflowCopy(s, '      field("text", "occupation", "Occupation", "Details", "occupation", target("txtOccupation"))');
  const record = await fullRecord();
  await s.store("two-forms", record);
  const checked = await s.run(["--check"]);
  assert.equal(checked.status, 0, checked.output);
  assert.match(checked.output, /two-forms\.json · CM-KAMAL application\n  Missing Occupation/);
  assert.match(checked.output, /two-forms\.json · Tiny application\n  Missing Tiny sector\n  Missing Tiny occupation/);

  const first = await s.run(["two-forms"], ["1", "Example occupation"]);
  assert.equal(first.status, 0, first.output);
  assert.match(first.output, /1\. CM-KAMAL application \(1 detail needed\)\n  2\. Tiny application \(2 details needed\)/);
  assert.match(first.output, /\[1 of 1\]\nOccupation\n> /);
  assert.doesNotMatch(first.output, /^Tiny sector\n> /m);

  const result = await s.run([], ["1", "2", "1"]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /2\. Tiny application \(1 detail needed\)/);
  assert.match(result.output, /\[1 of 1\]\n  1\. Tiny sector option\nTiny sector\n> /);
  assert.doesNotMatch(result.output, /^Tiny (occupation|district)\n> /m);
  assert.deepEqual(await s.read("two-forms"), {
    ...record, occupation: "Example occupation",
    forms: { ...record.forms, tiny: {
      sector: { hi: "नमूना", en: "Tiny sector option" }, codes: { district: "AG", sector: "01" }
    } }
  });
  const direct = await s.run(["--form", "tiny", "two-forms"]);
  assert.equal(direct.status, 0, direct.output);
  assert.equal(direct.prompts, 0);
  assert.match(direct.output, /Tiny application · Customer two-forms · 0 details needed/);

  const unknown = await s.run(["two-forms", "--form", "unknown"]);
  assert.equal(unknown.status, 1, unknown.output);
  assert.equal(unknown.prompts, 0);
  assert.match(unknown.output, /Unknown form unknown\. Valid form ids: cm-kamal, tiny/);
  assert.equal(s.fixture.publicRequests.length, 0);
});
