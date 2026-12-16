import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const script = join(root, "scripts", "customer.js");

async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(), "bhardo-customer-"));
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }));
  const file = (id) => join(cwd, "data", "customer", id + ".json");
  return {
    cwd, file,
    run(args, lines = [], executable = script) {
      const result = spawnSync(process.execPath, [executable, ...args], {
        cwd,
        input: lines.length ? lines.join("\n") + "\n" : "",
        encoding: "utf8",
        timeout: 10000,
        windowsHide: true
      });
      assert.ifError(result.error);
      assert.equal(result.stderr, "");
      return { status: result.status, output: result.stdout, prompts: result.stdout.split("\n").filter((line) => line.startsWith("> ")).length };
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
  // Change only the workflow in a disposable application copy.
  await cp(join(root, "src"), join(s.cwd, "src"), { recursive: true });
  const destination = join(s.cwd, "scripts", "customer.js");
  await mkdir(dirname(destination), { recursive: true });
  await cp(script, destination);
  await writeFile(join(s.cwd, "package.json"), '{"type":"module"}');
  const definition = join(s.cwd, "src", "workflows", "cm-kamal.js");
  const code = await readFile(definition, "utf8");
  await writeFile(definition, code.replace('      human("submit"', extraStep + ',\n      human("submit"'));
  return destination;
}

test("creates a new rural EPIC record from piped input and stores canonical Hindi selections", async (t) => {
  const s = await workspace(t);
  const result = s.run([], [
    "new", "demo-rural", "1", "0000 0000-0001", "ZZZ0000001", "12", "34",
    "1", "Unknown district", "Lucknow", "नमूना तहसील", "नमूना ब्लॉक", "नमूना गाँव",
    "2", "obc", "3", "नमूना व्यवसाय", "Sima", "Devi", "Example", "", "Seema Devi Example",
    "6000000001", "6000000002"
  ]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Choose an option by number or name/);
  assert.match(result.output, /Tehsil \(spell it as on the form\)/);
  assert.match(result.output, /Business \(spell it as on the form\)/);
  assert.match(result.output, /Sources disagree on name/);
  assert.doesNotMatch(result.output, /000000000001|Form-6 number\n> /);
  const record = await s.read("demo-rural");
  assert.deepEqual(record.address.current, {
    area: "rural", district: "लखनऊ", tehsil: "नमूना तहसील", block: "नमूना ब्लॉक", village: "नमूना गाँव"
  });
  assert.deepEqual(record.name, { firstName: "Sima", middleName: "Devi", lastName: "Example" });
  assert.equal(record.documents.aadhaar.name, "Sima Devi Example");
  assert.equal(record.documents.aadhaar.number, "000000000001");
  assert.equal(record.documents.voter.name, "Seema Devi Example");
  assert.equal(record.documents.voter.form6Number, undefined);
  assert.equal(record.forms["cm-kamal"].sector, "सेवा एवं तकनीकी क्षेत्र");
});

test("an existing name and DOB are kept, and the urban Form-6 branch asks only for the remaining facts", async (t) => {
  const s = await workspace(t);
  const original = { name: { firstName: "Tara", middleName: "Demo", lastName: "Example" }, dob: { dd: "02", mm: "Sep", yy: "1995" } };
  await s.store("1", original);
  const result = s.run(["1"], [
    "000000000003", "", "TEST-0003", "urban", "आगरा", "widowed", "ews",
    "कृषि", "नमूना दुकान", "", "", "", "6000000003", ""
  ]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Form-6 number/);
  assert.doesNotMatch(result.output, /^(First name|Middle name|Last name|Date of birth|Tehsil|Block|Village|EPIC booth)/m);
  const record = await s.read("1");
  assert.deepEqual(record.name, original.name);
  assert.deepEqual(record.dob, original.dob);
  assert.deepEqual(record.address.current, { area: "urban", district: "आगरा" });
  assert.deepEqual(record.documents.voter, { form6Number: "TEST0003", name: "Tara Demo Example" });
  assert.equal(record.contact.mobile, "6000000003");
  assert.equal(record.contact.alternateMobile, undefined);
  const offeredAgain = s.run(["1"], [""]);
  assert.equal(offeredAgain.status, 0, offeredAgain.output);
  assert.equal(offeredAgain.prompts, 1);
  assert.match(offeredAgain.output, /Alternate mobile \(optional\)/);
  assert.equal((await s.read("1")).contact.alternateMobile, undefined);
});

test("a complete file prompts for nothing, and a new workflow requirement prompts for just that fact", async (t) => {
  const s = await workspace(t);
  const record = await fullRecord();
  await s.store("complete", record);
  const before = await stat(s.file("complete"));
  const result = s.run(["complete"]);
  assert.equal(result.status, 0, result.output);
  assert.equal(result.prompts, 0);
  assert.match(result.output, /No details missing/);
  assert.equal((await stat(s.file("complete"))).mtimeMs, before.mtimeMs);

  const changed = await workflowCopy(s,
    '      field("text", "religion", "Religion", "Details", "religion", target("txtReligion"))');
  const update = s.run(["complete"], ["Test answer"], changed);
  assert.equal(update.status, 0, update.output);
  assert.equal(update.prompts, 1);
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
    const result = s.run([id], input, changed);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual((await s.read(id)).dob, expected);
    if (index === cases.length - 1) {
      assert.equal((result.output.match(/Enter a real date with a four-digit year/g) ?? []).length, 2);
    }
  }
});

test("ending piped input mid-interview preserves earlier answers and leaves no temporary file", async (t) => {
  const s = await workspace(t);
  const interrupted = s.run(["partial"], ["000000000003", "ZZZ0000001"]);
  assert.equal(interrupted.status, 130, interrupted.output);
  assert.match(interrupted.output, /Earlier answers are saved/);
  assert.deepEqual(await s.read("partial"), {
    documents: { aadhaar: { number: "000000000003" }, voter: { epicNumber: "ZZZ0000001" } }
  });
  assert.deepEqual(await readdir(dirname(s.file("partial"))), ["partial.json"]);
  const resumed = s.run(["partial"]);
  assert.equal(resumed.status, 130, resumed.output);
  assert.match(resumed.output, /^EPIC booth number/m);
  assert.doesNotMatch(resumed.output, /^Aadhaar number$|^EPIC number/m);
});

test("editing masks identity and bank numbers, updates a chosen fact, and keeps unknown values", async (t) => {
  const s = await workspace(t);
  const original = {
    documents: { aadhaar: { number: "000000000003" }, pan: { number: "ZZZZZ0000Z" } },
    bank: { accountNumber: "000000111222" },
    extra: { count: 42, flags: [true, false], text: "kept" }
  };
  await s.store("edited", original);
  const result = s.run(["edited", "--edit"], ["1", "0000 0000 0004"]);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Aadhaar number · •••• 0003/);
  assert.match(result.output, /PAN number · •••• 000Z/);
  assert.match(result.output, /Bank account number · •••• 1222/);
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
  const bad = s.run(["broken"]);
  assert.equal(bad.status, 1);
  assert.match(bad.output, /broken\.json is not a valid customer JSON object/);
  const before = await Promise.all(["broken", "missing"].map(async (id) => ({
    text: await readFile(s.file(id), "utf8"), mtime: (await stat(s.file(id))).mtimeMs
  })));
  const report = s.run(["--check"]);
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
