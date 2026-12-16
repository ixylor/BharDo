import { isResolved, optionContext } from "../src/data/selections.js";
import { getPath } from "../src/data/validate.js";

const { bilingual, codePath, obviousOption, searchOptions, matchStored, normalText } = globalThis.BharDo.optionTools;
const pageSize = 20;

export function optionPrompt(workflow, lists, ask, write, showHindi, otherWorkflows = []) {
  function label(option) {
    return showHindi ? option.en + " / " + option.hi : option.en;
  }

  async function resolved(question, record, offline = false) {
    if (!isResolved(workflow, question, record)) return false;
    const options = await lists.known(question.list, optionContext(workflow, record), offline);
    return isResolved(workflow, question, record, options);
  }

  async function reuse(question, record, offline) {
    const value = getPath(record, question.path);
    if (!bilingual(value) || getPath(record, codePath(workflow, question.list))) return undefined;
    const shared = otherWorkflows.some((other) => other.steps.some((step) =>
      step.list && step.value === question.path &&
      isResolved(other, { path: step.value, list: step.list }, record)));
    if (!shared) return undefined;
    const options = await lists.known(question.list, optionContext(workflow, record), offline);
    if (!options?.length) return { value };
    const matches = options.filter((option) => normalText(option.hi) === normalText(value.hi));
    if (matches.length !== 1) return undefined;
    const previous = matches[0];
    return { value, picked: { code: previous.code, before: value, previous } };
  }

  async function answer(question, record, editing) {
    const before = getPath(record, question.path);
    const code = getPath(record, codePath(workflow, question.list));
    const { options, reason } = await lists.list(question.list, optionContext(workflow, record));
    if (!options?.length) {
      write(reason + " A typed answer will be offered for selection again next time.");
      const raw = await ask(question.label + " (type a temporary answer or Enter to leave it as is)");
      return raw ? { value: raw } : undefined;
    }

    const previous = obviousOption(options, before, code);
    const chosen = (option) => ({
      value: { hi: option.hi, en: option.en },
      picked: { code: option.code, before, previous }
    });
    const same = (a, b) => normalText(a.hi) === normalText(b.hi) || a.en === b.en;
    const duplicates = new Set();
    const hindiCounts = new Map();
    const englishCounts = new Map();
    for (const option of options) {
      const hi = normalText(option.hi);
      hindiCounts.set(hi, (hindiCounts.get(hi) ?? 0) + 1);
      englishCounts.set(option.en, (englishCounts.get(option.en) ?? 0) + 1);
    }
    for (const option of options) {
      if (hindiCounts.get(normalText(option.hi)) > 1 || englishCounts.get(option.en) > 1) duplicates.add(option);
    }
    const description = (option) => label(option) + (duplicates.has(option) ? " (code " + option.code + ")" : "");
    if (previous && !editing) {
      if (!(await ask(description(previous) + ": use this? (Enter for yes)"))) return chosen(previous);
    }

    const bigList = options.length > pageSize;
    const searchPrompt = "Search " + question.label.toLowerCase() + " (Enter to browse)";
    let matches = options;
    let page = 0;
    let searching = bigList;
    if (duplicates.size) write("Some choices share a name. Look for the code shown next to each.");
    for (;;) {
      if (searching) {
        const query = await ask(searchPrompt + (editing ? ", or Q to leave unchanged" : ""));
        if (editing && /^q$/i.test(query)) return undefined;
        matches = searchOptions(options, query);
        page = 0;
        if (!matches.length) {
          write("No matches. Try a different spelling or fewer letters.");
          continue;
        }
        searching = false;
      }
      const offset = page * pageSize;
      const visible = matches.slice(offset, offset + pageSize);
      for (const [index, option] of visible.entries()) write("  " + (index + 1) + ". " + description(option));
      const next = offset + pageSize < matches.length;
      const help = [next && "N for next", page > 0 && "P for previous", bigList && "Enter to search",
        editing && "Q to leave unchanged"].filter(Boolean);
      const input = await ask(question.label + (help.length ? " (" + help.join(", ") + ")" : ""));
      if (editing && /^q$/i.test(input)) return undefined;
      if (!input && bigList) {
        searching = true;
      } else if (/^n$/i.test(input) && next) {
        page++;
      } else if (/^p$/i.test(input) && page > 0) {
        page--;
      } else {
        const numeric = /^[1-9]\d*$/.test(input) ? visible[Number(input) - 1] : undefined;
        const direct = matchStored(visible, input, undefined, true);
        if (numeric) return chosen(numeric);
        if (direct.length === 1 && !options.some((item) => item !== direct[0] && same(item, direct[0]))) {
          return chosen(direct[0]);
        }
        write("Choose one of the displayed numbers.");
      }
    }
  }

  return { resolved, reuse, answer };
}
