import "./options.js";
import "./sectors.js";
import "./cm-kamal.js";

export const { workflow } = globalThis.BharDo;
export const workflows = [workflow];

export function isWorkflowPage(url) {
  if (!url) return false;
  const { protocol, hostname, pathname } = new URL(url);
  const origin = protocol + "//" + hostname;
  const route = origin + workflow.path + "*";
  return pathname === workflow.path && (origin === workflow.origin ||
    chrome.runtime.getManifest().content_scripts.some(({ matches }) => matches.includes(route)));
}
