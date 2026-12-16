import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importPlaces } from "../../scripts/import-places.js";
import { listOptions } from "../../src/data/options.js";
import { districtNames } from "../../src/workflows/cm-kamal/district-names.js";

const folder = new URL("../../src/workflows/cm-kamal/options/places/", import.meta.url);

test("the local download has 80,343 distinct raw village labels when present", async (t) => {
  const source = await readFile(new URL("../../places-source.json", import.meta.url), "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (source === undefined) return t.skip("Local download is optional after import");
  const names = new Set();
  for (const { tehsils } of Object.values(JSON.parse(source).rural)) {
    for (const { villages } of Object.values(tehsils)) {
      for (const list of Object.values(villages)) {
        if (Array.isArray(list)) for (const [, name] of list) names.add(name);
      }
    }
  }
  assert.equal(names.size, 80343);
});

test("shipped place files cover every route and parent with compact bilingual options", async () => {
  let bytes = 0;
  let optionLines = 0;
  async function read(path) {
    const source = await readFile(new URL(path, folder), "utf8");
    bytes += Buffer.byteLength(source);
    for (const line of source.split("\n").filter((line) => line.startsWith('{"code":'))) {
      const json = line.replace(/,$/, "");
      assert.equal(JSON.stringify(JSON.parse(json)), json, path);
      optionLines++;
    }
    return JSON.parse(source);
  }

  function list(options, allowEmpty = false) {
    assert.ok(Array.isArray(options) && (options.length || allowEmpty));
    const codes = options.map(({ code, hi, en, ...extra }) => {
      assert.deepEqual(extra, {});
      assert.match(code, /^[a-z0-9_-]+$/i);
      for (const name of [hi, en]) {
        assert.ok(name);
        assert.equal(name, name.replace(/\s+/gu, " ").trim());
      }
      assert.doesNotMatch(en, /[\p{Script=Devanagari}\u200b-\u200d\u2060\ufeff]/u);
      return code;
    });
    assert.equal(new Set(codes).size, codes.length);
    return codes;
  }

  function keys(object, codes) {
    assert.deepEqual(Object.keys(object).sort(), [...codes].sort());
  }

  const index = await read("index.json");
  const districtCounts = { rural: 75, town: 75, corporation: 17 };
  keys(index, Object.keys(districtCounts));
  const counts = { rural: 0, town: 0, corporation: 0, blocks: 0, townBodies: 0, wards: 0, villages: 0, references: 0 };
  const villageNames = new Set();
  const empty = [];
  for (const [route, districts] of Object.entries(index)) {
    const districtCodes = list(districts);
    assert.equal(districtCodes.length, districtCounts[route]);
    assert.deepEqual((await readdir(new URL(route + "/", folder))).sort(), districtCodes.map((code) => code + ".json").sort());
    for (const district of districts) {
      assert.equal(district.en, districtNames.get(district.hi.normalize("NFC")));
      const area = await read(route + "/" + district.code + ".json");
      const tehsilCodes = list(area.tehsils);
      counts[route] += tehsilCodes.length;
      if (route !== "rural") {
        const field = route === "town" ? "townBodies" : "wards";
        keys(area[field], tehsilCodes);
        for (const options of Object.values(area[field])) counts[field] += list(options).length;
        continue;
      }

      keys(area.blocks, tehsilCodes);
      keys(area.villages, tehsilCodes);
      for (const tehsil of area.tehsils) {
        const blocks = area.blocks[tehsil.code];
        const allowEmpty = district.hi === "कन्नौज" && tehsil.hi === "हसेरन";
        if (!blocks.length) empty.push([district.hi, tehsil.hi]);
        const blockCodes = list(blocks, allowEmpty);
        counts.blocks += blockCodes.length;
        const villages = area.villages[tehsil.code];
        keys(villages, blockCodes);
        const seen = new Set();
        for (const code of blockCodes) {
          const options = villages[code];
          if (Array.isArray(options)) {
            const signature = JSON.stringify(options);
            assert.ok(!seen.has(signature), "equivalent village lists should use a reference");
            seen.add(signature);
            counts.villages += list(options).length;
            for (const { hi } of options) villageNames.add(hi);
          } else {
            assert.deepEqual(options, { ref: blockCodes[0] });
            assert.ok(options.ref !== code && Array.isArray(villages[options.ref]));
            counts.references++;
          }
        }
      }
    }
  }
  assert.deepEqual(empty, [["कन्नौज", "हसेरन"]]);
  assert.deepEqual(counts, {
    rural: 351, town: 351, corporation: 84, blocks: 1191, townBodies: 3781, wards: 7137,
    villages: 110247, references: 841
  });
  // The download has 80,343 distinct raw labels before entity and whitespace cleanup.
  assert.equal(villageNames.size, 80330);
  assert.equal(optionLines, 123309);
  assert.ok(bytes < 12_000_000);
});

test("village lookup follows a shared list and the known empty tehsil has no blocks", async () => {
  const bhadohi = { route: "rural", district: "198", tehsil: "997" };
  const first = await listOptions("cm-kamal", "village", { ...bhadohi, block: "2092" });
  assert.ok(first.some(({ hi, en }) => hi === "सुरहन" && en === "Surhan"));
  assert.strictEqual(await listOptions("cm-kamal", "village", { ...bhadohi, block: "2093" }), first);
  assert.deepEqual(await listOptions("cm-kamal", "block", { route: "rural", district: "160", tehsil: "1061" }), []);
});

test("the importer preserves Hindi spelling, decodes labels and is independent of object key order", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "bhardo-places-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }));
  const source = join(dir, "source.json");
  const output = join(dir, "output");
  const original = [["V", " \tफ़तेह\u00a0 नगर &#40;अ0न0 पा0&#41; ZA तप्‍पा\n"]];
  const detail = {
    name: "तहसील",
    blocks: [["Z", "एक"], ["A", "दो"], ["B", "तीन"]],
    villages: { A: "same", B: original, Z: original }
  };
  const download = {
    districts: { rural: [["D", "भदोही"]], town: [], corporation: [] },
    rural: { D: { tehsils: { Z: detail, A: { name: "दूसरी", blocks: [], villages: {} } } } },
    town: {}, corporation: {}
  };
  const path = join(output, "rural", "D.json");
  await writeFile(source, JSON.stringify(download));
  await importPlaces(source, output);
  const imported = await readFile(path, "utf8");
  assert.deepEqual(JSON.parse(imported).villages.Z, {
    Z: [{ code: "V", hi: "फ़तेह नगर (अ0न0 पा0) ZA तप्‍पा", en: "Fateh Nagar (A0N0 Pa0) ZA Tappa" }],
    A: { ref: "Z" }, B: { ref: "Z" }
  });
  download.rural.D.tehsils = { A: download.rural.D.tehsils.A, Z: detail };
  detail.villages = { Z: original, B: original, A: "same" };
  await writeFile(source, JSON.stringify(download));
  await importPlaces(source, output);
  assert.equal(await readFile(path, "utf8"), imported);
});
