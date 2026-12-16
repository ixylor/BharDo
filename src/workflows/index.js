import "../data/option-text.js";
import "./cm-kamal/workflow.js";

const formIds = ["cm-kamal"];

async function loadForm(id) {
  const file = new URL("./" + id + "/form.json", import.meta.url);
  // Read metadata at runtime so Chrome can restart the module service worker.
  const form = file.protocol === "file:"
    ? JSON.parse(await (await import("node:fs/promises")).readFile(file, "utf8"))
    : await (await fetch(file)).json();
  const definition = globalThis.BharDo.workflows[id];
  if (form.id !== id || !definition) throw new Error("Invalid workflow definition for " + id);
  const { origin, pathname: path } = new URL(form.address);
  return { ...definition, ...form, origin, path };
}

let registered;

export function listWorkflows() {
  return registered ??= Promise.all(formIds.map(loadForm));
}

export async function getWorkflow(id) {
  if (!id) return undefined;
  return (await listWorkflows()).find((form) => form.id === id);
}

export async function workflowForPage(url) {
  if (!url || !URL.canParse(url)) return undefined;
  const { origin, protocol, hostname, pathname } = new URL(url);
  const pattern = protocol + "//" + hostname + pathname + "*";
  return (await listWorkflows()).find((form) => pathname === form.path && (origin === form.origin ||
    globalThis.chrome?.runtime?.getManifest().content_scripts?.some(({ matches, js }) =>
      js.includes("src/workflows/" + form.id + "/workflow.js") && matches.includes(pattern))));
}
