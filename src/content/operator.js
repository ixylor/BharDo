(() => {
  const { workflow, fields } = globalThis.BharDo;
  const known = workflow.steps.flatMap(fields.targets);

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  // Radios belong together: if the workflow handles one choice in a group, the others are not missing fields.
  // (On CM-KAMAL the unused "neither" voter choice would even leave the form.)
  function handledGroup(input) {
    if (input.type !== "radio" || !input.name) return false;
    return Array.from(document.getElementsByName(input.name)).some((radio) =>
      radio.checked || known.some((selector) => radio.matches(selector)));
  }

  function unknownFields() {
    const inputs = document.querySelectorAll("input, textarea, select");
    const labels = [];
    for (const input of inputs) {
      if (["hidden", "button", "submit", "reset", "image"].includes(input.type) ||
          input.readOnly || input.matches(":disabled") || /captcha|otp/i.test(input.id + " " + input.name) ||
          known.some((selector) => input.matches(selector)) || !visible(input) || !fields.blank(input) ||
          handledGroup(input)) continue;
      if (input instanceof HTMLInputElement && input.closest(".sd-wrap, [role=listbox], .dropdown-menu") &&
          ["text", "search"].includes(input.type)) continue;
      const label = input.labels?.[0]?.textContent ?? input.getAttribute("aria-label") ??
        input.getAttribute("placeholder") ?? (input.id || input.name || "Unlabelled field");
      labels.push(label.replace(/\s+/g, " ").trim() || "Unlabelled field");
    }
    return [...new Set(labels)];
  }

  function displayNode(element) {
    if (visible(element)) return element;
    const trigger = element.nextElementSibling;
    return element.parentElement?.matches(".sd-wrap") && trigger?.matches("button.sd-trigger") &&
      visible(trigger) ? trigger : undefined;
  }

  function highlighter(step, onHighlight) {
    let current;
    return (clear = false) => {
      const next = clear ? undefined : fields.elements(step).map(displayNode).find(Boolean);
      if (next !== current) {
        current?.classList.remove("bhardo-waiting");
        current = next;
        current?.classList.add("bhardo-waiting");
        current?.scrollIntoView({ block: "center", inline: "nearest" });
      }
      if (current) onHighlight?.(current);
    };
  }

  function focusForOperator(element) {
    if (!element.isConnected || !visible(element) || element.matches(":disabled") || element.readOnly) return;
    const active = document.activeElement;
    if (active === element || active?.isContentEditable || active?.matches("textarea:read-write, input:read-write, select")) return;
    element.focus({ preventScroll: true });
  }

  function manualState(step) {
    const present = fields.elements(step).filter((element) => "value" in element && !element.matches(":disabled"));
    const populated = present.find((element) => !fields.blank(element));
    if (!populated) return { focused: false };
    const branch = step.type === "radio"
      ? Object.keys(step.options).find((value) => step.options[value].some((selector) => populated.matches(selector)))
      : undefined;
    const focused = populated === document.activeElement ||
      populated.closest(".sd-wrap")?.contains(document.activeElement);
    return { value: branch ?? populated.value, branch, focused };
  }

  globalThis.BharDo.operator = { unknownFields, highlighter, focusForOperator, manualState };
})();
