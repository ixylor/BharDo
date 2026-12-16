const form = document.getElementById("application");
const byId = (id) => document.getElementById(id);
const declarations = ["chkD1", "chkD2", "chkD3", "chkD4", "CheckBox1", "chkD6", "chkD5", "CheckBox2"];
const parents = {
  MainContent_rbUrban: ["urbanType", "MainContent_ddlDistrict", "MainContent_ddlTehsil", "MainContent_ddlBlock", "MainContent_ddlVillage"],
  MainContent_rbNagarNigam: ["MainContent_ddlDistrict", "MainContent_ddlTehsil", "MainContent_ddlBlock", "MainContent_ddlVillage"],
  MainContent_rbNagarPalika: ["MainContent_ddlDistrict", "MainContent_ddlTehsil", "MainContent_ddlBlock", "MainContent_ddlVillage"],
  MainContent_ddlDistrict: ["MainContent_ddlTehsil", "MainContent_ddlBlock", "MainContent_ddlVillage"],
  MainContent_ddlTehsil: ["MainContent_ddlBlock", "MainContent_ddlVillage"],
  MainContent_ddlBlock: ["MainContent_ddlVillage"],
  MainContent_ddlSector: ["MainContent_ddlVyavsay"]
};
const auditKey = "audit:" + (new URL(location.href).searchParams.get("sid") ?? "demo");

function audit(event) {
  const log = JSON.parse(sessionStorage.getItem(auditKey) ?? "[]");
  log.push(event);
  sessionStorage.setItem(auditKey, JSON.stringify(log));
}

function protectedField(id) {
  return /consent|decl|otp|captcha|txtAsstAadhaar/i.test(id) ||
    declarations.some((declaration) => id === "MainContent_" + declaration);
}

for (const type of ["input", "change", "blur"]) {
  document.addEventListener(type, (event) => {
    if (protectedField(event.target.id ?? "")) {
      audit({ kind: "protected", id: event.target.id, type, trusted: event.isTrusted });
    }
  }, true);
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  audit({ kind: "button", id: button.id, trusted: event.isTrusted });
  if (button.matches(".sd-trigger") && button.previousElementSibling?.matches("select:enabled")) {
    button.previousElementSibling.hidden = !button.previousElementSibling.hidden;
  }
}, true);

function voterControls() {
  const selected = form.elements.voterType.value;
  byId("epic-controls").hidden = selected !== "epic";
  byId("form6-controls").hidden = selected !== "form6";
  byId("txtEpic").disabled = selected !== "epic";
  byId("MainContent_txtEpicApprovalNo").disabled = selected !== "form6";
  unlock();
}

function unlock() {
  const declaration = byId("MainContent_chkEpicSelfDecl") ?? byId("MainContent_chkEpicAsstDecl");
  const off = form.elements.voterType.value !== "form6" && !declaration?.checked;
  byId("address").disabled = off;
  byId("confirm").disabled = off;
  const district = byId("MainContent_ddlDistrict");
  district.disabled = off || district.options.length < 2;
  const tehsil = byId("MainContent_ddlTehsil");
  if (Array.from(tehsil.options).some(({ value }) => value === "OLD")) tehsil.disabled = off;
}

function voterDetails() {
  byId("voter-details").replaceChildren(byId("verified-details").content.cloneNode(true));
  form.elements.epicVerified.value = "yes";
  unlock();
}

byId("helper-complete")?.addEventListener("click", () => {
  byId("MainContent_txtAadhaar").disabled = false;
});
byId("MainContent_txtAadhaarOtp")?.addEventListener("input", (event) => {
  if (event.target.value.length >= 4) {
    byId("voter").disabled = false;
    form.elements.otpVerified.value = "yes";
  }
});
byId("verify-epic").addEventListener("click", () => {
  if (byId("txtEpic").value) voterDetails();
});
byId("form6-done").addEventListener("click", () => {
  byId("form-message").textContent = "Form-6 prompt completed.";
});
byId("MainContent_txtConfirmName").addEventListener("change", (event) => {
  if (declarations.some((id) => !byId("MainContent_" + id).checked)) {
    event.target.value = "";
    byId("form-message").textContent = "Tick the declarations first.";
  }
});
byId("send-otp").addEventListener("click", (event) => {
  if (!byId("MainContent_chkAadhaarConsent").checked) event.preventDefault();
});

function asyncPostback(parent) {
  const data = new URLSearchParams(new FormData(form));
  data.set("parent", parent);
  for (const child of parents[parent]) data.delete(child);

  const fallback = () => {
    const full = document.createElement("form");
    full.method = "post";
    data.set("action", "fallback");
    for (const [name, value] of data) {
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = name;
      field.value = value;
      full.append(field);
    }
    document.body.append(full);
    full.submit();
  };
  const request = new XMLHttpRequest();
  request.open("POST", location.pathname + location.search);
  request.setRequestHeader("X-Requested-With", "XMLHttpRequest");
  request.setRequestHeader("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8");
  request.addEventListener("load", () => {
    if (request.status !== 200) {
      if (!request.getResponseHeader("X-Fixture-No-Reload")) fallback();
      return;
    }
    byId("dependent-selects").innerHTML = request.responseText;
    audit({ kind: "replacement", parent });
  });
  request.addEventListener("error", fallback);
  request.send(data);
}

form.addEventListener("change", (event) => {
  const { id, name, value } = event.target;
  if (name === "voterType") {
    if (value === "neither") {
      alert("A voter document is required.");
      location.href = "/";
      return;
    }
    voterControls();
  }
  if (id.endsWith("chkEpicSelfDecl") || id.endsWith("chkEpicAsstDecl")) unlock();
  if ((name === "area" || name === "urbanType") && parents[id]) asyncPostback(id);
  if (event.target.matches("select")) {
    audit({ kind: "select", id, value });
    if (parents[id]) asyncPostback(id);
  }
});

if (form.elements.epicVerified.value === "yes") voterDetails();
voterControls();
