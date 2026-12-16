import { setTimeout } from "node:timers/promises";
import "../../data/option-text.js";
import { districtNames } from "./district-names.js";

const { bilingual, cleanLabel, decodeEntities: decode, matchStored, normalText, placeOption } = globalThis.BharDo.optionTools;
const prefix = "ctl00$MainContent$";
const controls = {
  district: "ddlDistrict", tehsil: "ddlTehsil", block: "ddlBlock",
  village: "ddlVillage", townBody: "ddlBlock", ward: "ddlVillage",
  sector: "ddlSector", business: "ddlVyavsay"
};
const controlsWithNames = new Set(Object.values(controls).map((name) => prefix + name));
const stateName = /^__(?:VIEWSTATE(?:FIELDCOUNT|GENERATOR|ENCRYPTED|\d+)?|EVENTVALIDATION|PREVIOUSPAGE|LASTFOCUS)$/;
const radioTargets = {
  area: { rural: "rbRural", urban: "rbUrban" },
  urbanType: { town: "rbNagarPalika", corporation: "rbNagarNigam" }
};
class ChangedOption extends Error {}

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
        // The live page puts line breaks and tabs around option text.
        const hi = cleanLabel(decode(label.replace(/<[^>]*>/g, "")));
        if (value && value !== "0" && value !== "-1" && hi && !properties.has("disabled")) {
          const option = placeOption(hi, value);
          if (name === prefix + controls.district) option.en = districtNames.get(normalText(hi)) ?? option.en;
          list.push(option);
        }
      }
      lists.set(name, list);
    }
    if (lists.size || hidden.has("__VIEWSTATE")) return { hidden, radio, lists };
  }
  throw new Error("Public option form unavailable");
}

function endpoint(workflow) {
  if (process.env.NODE_TEST_CONTEXT) {
    const address = new URL(process.env.BHARDO_TEST_FORM_URL);
    if (address.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(address.hostname) ||
        address.username || address.password || address.pathname !== workflow.path || address.search || address.hash) {
      throw new Error("Test form address must be the local fixture");
    }
    return address;
  }
  return new URL(workflow.address);
}

function planned({ parentCodes, choices }, key) {
  const type = parentCodes.route;
  if (key === "sector") return [];
  if (key === "business") return choices.sector
    ? [{ field: "sector", answer: choices.sector, code: choices.sector.code }]
    : undefined;
  if (!["rural", "town", "corporation"].includes(type)) return undefined;
  const area = type === "rural" ? "rural" : "urban";
  const last = area === "rural" ? ["block", "village"] : type === "town" ? ["townBody"] : ["ward"];
  const path = ["district", "tehsil", ...last];
  const end = path.indexOf(key);
  if (end === -1) return undefined;
  const plan = [{ field: "area", radio: radioTargets.area[area] }];
  if (area === "urban") plan.push({ field: "urbanType", radio: radioTargets.urbanType[type] });
  for (const field of path.slice(0, end)) {
    const answer = choices[field];
    const code = answer?.code;
    if (!bilingual(answer) || typeof code !== "string" || !code) return undefined;
    plan.push({ field, answer, code });
  }
  return plan;
}

export function legacyCacheIdentity(field, context) {
  if (field === "sector" || field === "business") return undefined;
  const plan = planned(context, field);
  if (plan) return [plan.map(({ field, radio, code, answer }) =>
    [field, radio ?? code, answer && normalText(answer.hi)]), field];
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
    if (!exact || exact.length !== 1 || exact[0].code !== code) {
      throw new ChangedOption("An earlier saved choice no longer matches its public option. Update that field first.");
    }
    body.set(fieldName, exact[0].code);
  }
  return body;
}

export function publicOptions(workflow) {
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
        const response = await fetch(endpoint(workflow), {
          method: body ? "POST" : "GET", body, headers, redirect: "error", signal: AbortSignal.timeout(15000)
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

  async function lookup(key, context) {
    const plan = planned(context, key);
    if (!plan) return { reason: "Choose the earlier fields from their lists first." };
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
      if (!options?.length) return { reason: "The form returned no choices for this field." };
      return { options };
    } catch (error) {
      form = undefined;
      applied = [];
      return { reason: error instanceof ChangedOption ? error.message : "The public option list is unavailable." };
    }
  }

  return {
    list(key, context) {
      const next = queue.then(() => lookup(key, context));
      queue = next.catch(() => {});
      return next;
    }
  };
}
