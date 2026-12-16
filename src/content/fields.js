(() => {
  const BharDo = globalThis.BharDo ??= {};
  const { matchStored, normalText } = BharDo.optionTools;
  const nodeIds = new WeakMap();
  let nextNodeId = 0;

  function placeholder(option, index) {
    return !option.value.trim() || option.value === "-1" ||
      (index === 0 && (option.value === "0" || option.disabled || option.hidden) &&
        /select|choose|चुन|चयन/iu.test(normalText(option.text)));
  }

  function matchOption(options, wanted, byText = false) {
    const usable = Array.from(options).filter((option, index) => !placeholder(option, index) &&
      !option.disabled && !option.parentElement?.matches("optgroup:disabled"));
    const exact = byText || typeof wanted === "object" ? [] : usable.filter((option) => option.value === wanted);
    const matches = typeof wanted === "object"
      ? matchStored(usable.map((option) => ({ hi: option.text, value: option.value, option })), wanted.answer, wanted.code)
        .map(({ option }) => option)
      : exact.length ? exact : usable.filter((option) => normalText(option.text) === normalText(wanted));
    if (matches.length > 1) return { code: "OPTION_AMBIGUOUS" };
    if (matches.length === 1) return { option: matches[0] };
    return { code: usable.length ? "OPTION_NOT_FOUND" : "OPTIONS_NOT_LOADED" };
  }

  function find(selectors) {
    for (const selector of selectors) {
      const matches = document.querySelectorAll(selector);
      if (matches.length > 1) return { code: "FIELD_NOT_FOUND", detail: "More than one field matched." };
      if (matches.length === 1) return { element: matches[0] };
    }
    return { code: "FIELD_NOT_FOUND" };
  }

  function field(step, value) {
    const result = find(step.type === "radio" ? step.options[value] ?? [] : step.target);
    if (!result.element) return result;
    const { element } = result;
    const allowed = step.type === "select" ? element instanceof HTMLSelectElement && !element.multiple
      : element instanceof HTMLInputElement &&
        (step.type === "radio" ? element.type === "radio" : ["text", "tel", "password"].includes(element.type));
    if (!allowed || /captcha|otp|consent|decl/i.test(element.id + " " + element.name)) {
      return { code: "BAD_DATA", detail: "The field is reserved for the operator or has an unexpected type." };
    }
    if (element.matches(":disabled")) return { element, code: "FIELD_DISABLED" };
    return result;
  }

  function targets(step) {
    if (step.type === "radio") return Object.values(step.options).flat();
    if (step.type === "human") return [...(step.covers ?? []), ...(step.presentWhen ? [step.presentWhen] : [])];
    return step.target ?? [];
  }

  function elements(step) {
    return [...new Set(targets(step).flatMap((selector) => [...document.querySelectorAll(selector)]))];
  }

  function blank(element) {
    if (["radio", "checkbox"].includes(element.type)) return !element.checked;
    if (element instanceof HTMLSelectElement) {
      return !Array.from(element.selectedOptions).some((option) => !placeholder(option, option.index));
    }
    return !element.value.trim();
  }

  function stamp(element) {
    if (!element) return "";
    if (!nodeIds.has(element)) nodeIds.set(element, ++nextNodeId);
    const options = element instanceof HTMLSelectElement
      ? Array.from(element.options, (option) => [
        option.value, option.text, option.disabled, option.parentElement?.matches("optgroup:disabled")
      ])
      : [];
    return JSON.stringify([nodeIds.get(element), element.matches(":disabled"), options]);
  }

  function holds(step, element, value) {
    if (step.type === "radio") return element.checked;
    if (step.type === "select") {
      const { option } = matchOption(element.options, value, Boolean(step.options));
      return Boolean(option && element.selectedIndex === option.index);
    }
    return element.value === value;
  }

  function syncTrigger(element) {
    if (!element.parentElement?.matches(".sd-wrap")) return;
    const trigger = element.nextElementSibling;
    const text = element.selectedOptions[0]?.text;
    if (text !== undefined && trigger?.matches("button.sd-trigger") && trigger.textContent !== text) {
      trigger.textContent = text;
    }
  }

  function setField(step, element, value, option, changeOnly = false) {
    if (!changeOnly) {
      const [prototype, key, next] = step.type === "select"
        ? [HTMLSelectElement.prototype, "selectedIndex", option.index]
        : step.type === "radio" ? [HTMLInputElement.prototype, "checked", true]
          : [HTMLInputElement.prototype, "value", value];
      Object.getOwnPropertyDescriptor(prototype, key).set.call(element, next);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }
    element.dispatchEvent(new Event("change", { bubbles: true }));
    if (step.type === "text") element.dispatchEvent(new Event("blur", { bubbles: true }));
    if (step.type === "select") syncTrigger(element);
  }

  function waitFor(check, { signal, timeout, sample = 75 }) {
    return new Promise((resolve, reject) => {
      const end = timeout === undefined ? Infinity : performance.now() + timeout;
      const observer = new MutationObserver(evaluate);
      let timer;
      function cleanup() {
        clearTimeout(timer);
        observer.disconnect();
        signal.removeEventListener("abort", abort);
        document.removeEventListener("change", evaluate, true);
        document.removeEventListener("input", evaluate, true);
      }
      function abort() {
        cleanup();
        reject(signal.reason);
      }
      function evaluate() {
        clearTimeout(timer);
        try {
          const result = check();
          const now = performance.now();
          if (result.ready || now >= end) {
            cleanup();
            resolve(result);
          } else if (Number.isFinite(sample) || Number.isFinite(end)) {
            timer = setTimeout(evaluate, Math.min(sample, end - now));
          }
        } catch (error) {
          cleanup();
          reject(error);
        }
      }
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      document.addEventListener("change", evaluate, true);
      document.addEventListener("input", evaluate, true);
      evaluate();
    });
  }

  function humanDone({ any, enabled, checked }) {
    if (any) return any.some((selector) => document.querySelector(selector));
    if (enabled) return Boolean(document.querySelector(enabled + ":enabled"));
    return checked.every((selector) => document.querySelector(selector + ":checked"));
  }

  BharDo.fields = { normalText, matchOption, find, field, targets, elements, blank, stamp, holds,
    syncTrigger, setField, waitFor, humanDone };
})();
