import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import "./option-text.js";

const { bilingual, cleanLabel, matchStored, normalText } = globalThis.BharDo.optionTools;
const files = new Map();
const lifetime = 30 * 24 * 60 * 60 * 1000;
const segment = (value) => typeof value === "string" && /^[a-z0-9_-]+$/i.test(value);
const routes = ["rural", "town", "corporation"];
const rows = (value) => Array.isArray(value) ? value : [];
const ancestors = {
  sector: [], business: ["sector"], district: ["route"], tehsil: ["route", "district"],
  block: ["route", "district", "tehsil"], village: ["route", "district", "tehsil", "block"],
  townBody: ["route", "district", "tehsil"], ward: ["route", "district", "tehsil"]
};

async function formFile(formId, file) {
  if (!segment(formId)) return undefined;
  const url = new URL("../workflows/" + formId + "/" + file, import.meta.url);
  if (!files.has(url.href)) {
    files.set(url.href, readFile(url, "utf8").then(JSON.parse, (error) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    }));
  }
  return files.get(url.href);
}

export async function listOptions(formId, field, parentCodes = {}) {
  const { route, district, tehsil, block, sector } = parentCodes;
  if (field === "sector" || field === "business") {
    const catalog = await formFile(formId, "options/sectors.json");
    return rows(field === "sector" ? catalog?.sectors : catalog?.businesses?.[sector]);
  }
  if (!routes.includes(route)) return [];
  if (field === "district") return rows((await formFile(formId, "options/places/index.json"))?.[route]);
  if (!segment(district)) return [];
  const record = await formFile(formId, "options/places/" + route + "/" + district + ".json");
  if (field === "tehsil") return rows(record?.tehsils);
  if (field === "block") return rows(record?.blocks?.[tehsil]);
  if (field === "townBody") return rows(record?.townBodies?.[tehsil]);
  if (field === "ward") return rows(record?.wards?.[tehsil]);
  if (field !== "village") return [];
  const blocks = record?.villages?.[tehsil];
  const selected = blocks?.[block];
  if (Array.isArray(selected)) return selected;
  return rows(blocks?.[selected?.ref]);
}

export async function findOption(formId, field, parentCodes, query) {
  if (!query) return undefined;
  const rows = await listOptions(formId, field, parentCodes);
  const code = typeof query === "string" ? query : query.code;
  const hi = typeof query === "object" ? query.hi : undefined;
  const exact = code && rows.find((row) => row.code === code && (!hi || normalText(hi) === normalText(row.hi)));
  if (exact) return exact;
  const matches = matchStored(rows, hi ?? query.en ?? query, undefined, true);
  return matches.length === 1 ? matches[0] : undefined;
}

async function readCache(path) {
  try {
    const { time, options } = JSON.parse(await readFile(path, "utf8"));
    const age = Date.now() - time;
    if (age >= 0 && age < lifetime && Array.isArray(options) && options.length &&
        options.every((option) => bilingual(option) && typeof (option.code ?? option.value) === "string")) {
      return options.map(({ code, value, hi, en }) => ({ code: code ?? value, hi: cleanLabel(hi), en: cleanLabel(en) }));
    }
  } catch {
    // An unavailable cache is a miss.
  }
}

async function saveCache(directory, path, options) {
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(temporary, JSON.stringify({ time: Date.now(), options }), "utf8");
    await rename(temporary, path);
  } catch {
    // A live list remains usable when the cache cannot be written.
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export function openOptions(form, { refresh = false, directory = resolve("data", "cache") } = {}) {
  let providerModule;
  let provider;
  const fetched = new Map();
  const unavailable = { reason: "No list is available for this field." };
  const canFetch = segment(form.id) && /^[a-z0-9_-]+\.js$/i.test(form.publicOptions ?? "");

  function publicProvider() {
    return providerModule ??= import(new URL("../workflows/" + form.id + "/" + form.publicOptions, import.meta.url));
  }

  function cacheFile(identity) {
    const hash = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
    return join(directory, hash + ".json");
  }

  function cachePath(field, { parentCodes, choices }) {
    const keys = Object.hasOwn(ancestors, field) ? ancestors[field] : Object.keys(parentCodes).sort();
    const identity = keys
      .map((key) => [key, parentCodes[key], choices[key]?.hi && normalText(choices[key].hi)]);
    return cacheFile([form.id, field, identity]);
  }

  async function stored(field, context) {
    const bundled = await listOptions(form.id, field, context.parentCodes);
    if (bundled.length) return bundled;
    const cached = await readCache(cachePath(field, context));
    if (cached || !canFetch) return cached;
    const { legacyCacheIdentity } = await publicProvider();
    const identity = legacyCacheIdentity?.(field, context);
    if (identity) return readCache(cacheFile(identity));
  }

  async function fresh(field, context) {
    if (!canFetch) return unavailable;
    const path = cachePath(field, context);
    if (!fetched.has(path)) {
      fetched.set(path, (async () => {
        provider ??= publicProvider().then(({ publicOptions }) => publicOptions(form));
        const result = await (await provider).list(field, context);
        if (!result.options?.length) return result;
        const options = result.options.map(({ code, hi, en }) => ({ code, hi, en }));
        await saveCache(directory, path, options);
        return { options };
      })());
    }
    return fetched.get(path);
  }

  return {
    async known(field, context, offline = false) {
      if (refresh && !offline) return (await fresh(field, context)).options;
      return stored(field, context);
    },
    async list(field, context) {
      if (!refresh) {
        const options = await stored(field, context);
        if (options?.length) return { options };
      }
      return fresh(field, context);
    }
  };
}
