import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import "../src/data/option-text.js";
import { districtNames } from "../src/workflows/cm-kamal/district-names.js";

const { bilingual, decodeEntities, normalText, placeOption } = globalThis.BharDo.optionTools;
const destination = fileURLToPath(new URL("../src/workflows/cm-kamal/options/places/", import.meta.url));
const routes = ["rural", "town", "corporation"];
const establishedNames = new Map([...districtNames].map(([hi, en]) => [normalText(hi), en]));

function options(entries, parent, districts = false) {
  if (!Array.isArray(entries)) throw new Error("Missing list for " + parent);
  const keys = new Set();
  return entries.map(([code, name]) => {
    if (typeof code !== "string" || !/^[a-z0-9_-]+$/i.test(code) || keys.has(code)) {
      throw new Error("Invalid or repeated option code in " + parent);
    }
    if (typeof name !== "string" || !name.trim()) throw new Error("Empty name in " + parent);
    keys.add(code);
    const row = placeOption(decodeEntities(name), code);
    if (districts) row.en = establishedNames.get(normalText(row.hi)) ?? row.en;
    if (!bilingual(row)) throw new Error("Invalid labels in " + parent + "/" + code);
    return row;
  });
}

function ruralLists(detail, parent) {
  const blocks = options(detail.blocks, parent + "/blocks");
  const first = blocks[0]?.code;
  const seen = new Map();
  const villages = Object.fromEntries(blocks.map(({ code }) => {
    const source = detail.villages?.[code];
    if (source === "same") {
      if (code === first || !Array.isArray(detail.villages[first])) {
        throw new Error("Village list reference has no source in " + parent);
      }
      return [code, { ref: first }];
    }
    const list = options(source, parent + "/" + code + "/villages");
    const key = JSON.stringify(list);
    if (seen.has(key)) return [code, { ref: seen.get(key) }];
    seen.set(key, code);
    return [code, list];
  }));
  if (Object.keys(detail.villages ?? {}).length !== blocks.length) {
    throw new Error("Village lists do not match the blocks in " + parent);
  }
  return { blocks, villages };
}

function districtData(route, district, detail) {
  const parent = route + "/" + district;
  if (!detail?.tehsils) throw new Error("Missing district " + parent);
  const tehsils = options(Object.keys(detail.tehsils).sort().map((code) => [code, detail.tehsils[code].name]), parent);
  const output = { tehsils };
  const fields = { rural: ["blocks", "villages"], town: ["townBodies"], corporation: ["wards"] }[route];
  const rows = tehsils.map(({ code }) => {
    const tehsil = detail.tehsils[code];
    const path = parent + "/" + code;
    const lists = route === "rural" ? ruralLists(tehsil, path) : route === "town"
      ? { townBodies: options(tehsil.bodies, path) }
      : { wards: options(tehsil.wards, path) };
    return [code, lists];
  });
  for (const field of fields) {
    output[field] = Object.fromEntries(rows.map(([code, lists]) => [code, lists[field]]));
  }
  return output;
}

function compactOptions(value, depth = 0) {
  if (!value || typeof value !== "object" || typeof value.ref === "string") {
    return JSON.stringify(value);
  }
  const padding = "  ".repeat(depth);
  if (Array.isArray(value)) {
    return value.length ? "[\n" + value.map((row) => JSON.stringify(row)).join(",\n") + "\n" + padding + "]" : "[]";
  }
  const entries = Object.entries(value).map(([key, child]) =>
    padding + "  " + JSON.stringify(key) + ": " + compactOptions(child, depth + 1));
  return entries.length ? "{\n" + entries.join(",\n") + "\n" + padding + "}" : "{}";
}

export async function importPlaces(source, output = destination) {
  const download = JSON.parse(await readFile(source, "utf8"));
  const index = Object.fromEntries(routes.map((route) =>
    [route, options(download.districts?.[route], route, true)]));
  const files = new Map([["index.json", index]]);
  for (const route of routes) {
    if (Object.keys(download[route] ?? {}).length !== index[route].length) {
      throw new Error("District index does not match the download for " + route);
    }
    for (const { code } of index[route]) {
      files.set(route + "/" + code + ".json", districtData(route, code, download[route][code]));
    }
  }
  let bytes = 0;
  for (const [name, data] of files) {
    const file = join(output, name);
    const json = compactOptions(data) + "\n";
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, json, "utf8");
    bytes += Buffer.byteLength(json);
  }
  return { files: files.size, bytes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, bytes } = await importPlaces(process.argv[2] ?? "places-source.json", process.argv[3]);
  console.log(files + " place files, " + (bytes / 1e6).toFixed(2) + " MB");
}
