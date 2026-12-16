import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { workflow } from "../src/workflows/current.js";
import { getPath } from "../src/data/validate.js";

const { bilingual, codePath, matchStored, placeOption } = globalThis.BharDo.optionTools;
const prefix = "ctl00$MainContent$";
const controls = {
  district: "ddlDistrict", tehsil: "ddlTehsil", block: "ddlBlock",
  village: "ddlVillage", townBody: "ddlBlock", ward: "ddlVillage"
};
const controlsWithNames = new Set(Object.values(controls).map((name) => prefix + name));
const stateName = /^__(?:VIEWSTATE(?:FIELDCOUNT|GENERATOR|ENCRYPTED|\d+)?|EVENTVALIDATION|PREVIOUSPAGE|LASTFOCUS)$/;
const radioTargets = {
  area: { rural: "rbRural", urban: "rbUrban" },
  urbanType: { town: "rbNagarPalika", corporation: "rbNagarNigam" }
};
const ttl = 30 * 24 * 60 * 60 * 1000;
const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—" };
class ChangedOption extends Error {}

function decode(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
    if (code.startsWith("#")) {
      const number = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return number >= 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity;
    }
    return Object.hasOwn(entities, code) ? entities[code] : entity;
  });
}

function attributes(markup) {
  const result = new Map();
  for (const [, name, double, single, bare] of markup.matchAll(
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g
  )) {
    result.set(name.toLowerCase(), decode(double ?? single ?? bare ?? ""));
  }
  return result;
}

function disabledFieldsets(markup) {
  const opened = [];
  const ranges = [];
  for (const token of markup.matchAll(/<(\/?)(?:fieldset)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (token[1]) {
      const start = opened.pop();
      if (start !== undefined) ranges.push([start, token.index]);
    } else {
      opened.push(attributes(token[2]).has("disabled") ? token.index : undefined);
    }
  }
  for (const start of opened) if (start !== undefined) ranges.push([start, markup.length]);
  return (index) => ranges.some(([start, end]) => index > start && index < end);
}

export function readForm(html) {
  const text = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  for (const [, markup] of text.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form\s*>/gi)) {
    const hidden = new Map();
    const radio = new Map();
    const radioNames = new Set(Object.keys(radioTargets).map((key) => prefix + key));
    const lists = new Map();
    const disabledByParent = disabledFieldsets(markup);
    for (const input of markup.matchAll(/<input\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
      const [, source] = input;
      const attr = attributes(source);
      const type = attr.get("type")?.toLowerCase();
      const name = attr.get("name");
      if (!name || attr.has("disabled") || disabledByParent(input.index)) continue;
      if (type === "hidden" && stateName.test(name)) hidden.set(name, attr.get("value") ?? "");
      if (type === "radio" && radioNames.has(name) && attr.has("checked")) radio.set(name, attr.get("value"));
    }
    for (const select of markup.matchAll(/<select\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/select\s*>/gi)) {
      const [, source, options] = select;
      const attr = attributes(source);
      const name = attr.get("name");
      if (!controlsWithNames.has(name) || attr.has("disabled") || disabledByParent(select.index)) continue;
      const list = [];
      const groups = options.replace(/<optgroup\b([^>]*)>([\s\S]*?)<\/optgroup\s*>/gi,
        (_, group, children) => attributes(group).has("disabled") ? "" : children);
      for (const [, option, label] of groups.matchAll(/<option\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)(?=<option\b|$)/gi)) {
        const properties = attributes(option);
        const value = properties.get("value")?.trim();
        const hi = decode(label.replace(/<[^>]*>/g, "")).replace(/\s+/gu, " ").trim();
        if (value && value !== "0" && value !== "-1" && hi && !properties.has("disabled")) {
          list.push(placeOption(hi, value));
        }
      }
      lists.set(name, list);
    }
    if (lists.size || hidden.has("__VIEWSTATE")) return { hidden, radio, lists };
  }
  throw new Error("Public option form unavailable");
}

function endpoint() {
  if (process.env.NODE_TEST_CONTEXT) {
    const address = new URL(process.env.BHARDO_TEST_FORM_URL);
    if (address.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(address.hostname) ||
        address.username || address.password || address.pathname !== workflow.path || address.search || address.hash) {
      throw new Error("Test form address must be the local fixture");
    }
    return address;
  }
  return new URL(workflow.path, workflow.origin);
}

function planned(record, key) {
  const area = getPath(record, "address.current.area");
  const type = getPath(record, "address.current.urbanType");
  if (!Object.hasOwn(radioTargets.area, area) ||
      (area === "urban" && !Object.hasOwn(radioTargets.urbanType, type))) return undefined;
  const last = area === "rural" ? ["block", "village"] : type === "town" ? ["townBody"] : ["ward"];
  const path = ["district", "tehsil", ...last];
  const end = path.indexOf(key);
  if (end === -1) return undefined;
  const plan = [{ field: "area", radio: radioTargets.area[area] }];
  if (area === "urban") plan.push({ field: "urbanType", radio: radioTargets.urbanType[type] });
  for (const field of path.slice(0, end)) {
    const addressKey = field === "townBody" ? "city" : field;
    const answer = getPath(record, "address.current." + addressKey);
    const code = getPath(record, codePath(workflow, field));
    if (!bilingual(answer) || typeof code !== "string" || !code) return undefined;
    plan.push({ field, answer, code });
  }
  return plan;
}

function listPath(directory, plan, key) {
  const identity = plan.map(({ field, radio, code, answer }) => [field, radio ?? code, answer?.hi]);
  const hash = createHash("sha256").update(JSON.stringify([identity, key])).digest("hex");
  return join(directory, hash + ".json");
}

async function readCache(path) {
  try {
    const { time, options } = JSON.parse(await readFile(path, "utf8"));
    const age = Date.now() - time;
    if (age >= 0 && age < ttl && Array.isArray(options) && options.length &&
        options.every((option) => bilingual(option) && typeof option.value === "string")) return options;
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

function postback(form, previous, step) {
  const body = new URLSearchParams(form.hidden);
  const name = prefix + (step.radio ?? controls[step.field]);
  body.set("__EVENTTARGET", name);
  body.set("__EVENTARGUMENT", "");
  body.set(prefix + "rblEpicAvailable", "No");
  for (const { field, radio, answer, code } of [...previous, step]) {
    if (radio) {
      body.set(prefix + field, radio);
      continue;
    }
    const fieldName = prefix + controls[field];
    const options = form.lists.get(fieldName);
    const exact = options && matchStored(options, answer, code);
    if (!exact || exact.length !== 1 || exact[0].value !== code) {
      throw new ChangedOption("An earlier saved address no longer matches its public option. Update that field first.");
    }
    body.set(fieldName, exact[0].value);
  }
  return body;
}

export function addressLists(directory = resolve("data", "cache")) {
  const cookies = new Map();
  let nextRequest = 0;
  let form;
  let applied = [];
  let queue = Promise.resolve();

  async function request(body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      while (performance.now() < nextRequest) await setTimeout(Math.ceil(nextRequest - performance.now()));
      try {
        const headers = new Headers();
        headers.set("Accept", "text/html");
        if (cookies.size) headers.set("Cookie", [...cookies].map(([name, value]) => name + "=" + value).join("; "));
        const response = await fetch(endpoint(), {
          method: body ? "POST" : "GET", body, headers, redirect: "error", signal: AbortSignal.timeout(5000)
        });
        for (const header of response.headers.getSetCookie()) {
          const pair = header.split(";")[0];
          const equals = pair.indexOf("=");
          if (equals < 1) continue;
          if (/;\s*max-age=0(?:;|$)/i.test(header)) cookies.delete(pair.slice(0, equals));
          else cookies.set(pair.slice(0, equals), pair.slice(equals + 1));
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error("Public form request failed");
        }
        return readForm(await response.text());
      } catch (error) {
        if (attempt) throw error;
      } finally {
        nextRequest = performance.now() + 300;
      }
    }
  }

  async function lookup(record, key) {
    const plan = planned(record, key);
    if (!plan) return { reason: "Choose the earlier address fields from their lists first." };
    const path = listPath(directory, plan, key);
    const cached = await readCache(path);
    if (cached) return { options: cached };
    try {
      if (!form || applied.some((entry, index) => JSON.stringify(entry) !== JSON.stringify(plan[index]))) {
        form = await request();
        applied = [];
      }
      for (const next of plan.slice(applied.length)) {
        const alreadyRural = next.radio === "rbRural" &&
          form.radio.get(prefix + "area") === "rbRural" && form.lists.get(prefix + "ddlDistrict")?.length;
        if (!alreadyRural) form = await request(postback(form, applied, next));
        applied.push(next);
      }
      const options = form.lists.get(prefix + controls[key]);
      if (!options?.length) return { reason: "The form returned no choices for this address." };
      await saveCache(directory, path, options);
      return { options };
    } catch (error) {
      form = undefined;
      applied = [];
      return { reason: error instanceof ChangedOption ? error.message : "The public address list is unavailable." };
    }
  }

  return {
    async cached(record, key) {
      const plan = planned(record, key);
      return plan ? readCache(listPath(directory, plan, key)) : undefined;
    },
    list(record, key) {
      const next = queue.then(() => lookup(record, key));
      queue = next.catch(() => {});
      return next;
    }
  };
}
