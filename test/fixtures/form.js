const prefix = "MainContent_";
export const path = "/Apply/Aavedan.aspx";
export const declarationIds = ["chkD1", "chkD2", "chkD3", "chkD4", "CheckBox1", "chkD6", "chkD5", "CheckBox2"];
const escape = (value = "") => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));
const checked = (state, key) => state[key] ? " checked" : "";
const disabled = (condition) => condition ? " disabled" : "";

function input(state, id, label, { type = "text", off = false, max = "", bare = false } = {}) {
  const key = bare ? id : prefix + id;
  return '<label>' + label + ' <input id="' + key + '" name="' + key + '" type="' + type + '"' +
    (type === "checkbox" ? checked(state, key) : ' value="' + escape(type === "password" ? "" : state[key]) + '"') +
    (max ? ' maxlength="' + max + '"' : "") + disabled(off) + '></label>';
}

function radios(state, name, options, off = false, bare = false) {
  return options.map(([id, value, label]) => '<label><input type="radio" id="' + (bare ? id : prefix + id) +
    '" name="' + name + '" value="' + value + '"' + (state[name] === value ? " checked" : "") +
    disabled(off) + '> ' + label + '</label>').join("");
}

function options(state, id, label, choices, off) {
  const key = prefix + id;
  const items = [["", "Choose " + label], ...choices];
  const text = items.find(([value]) => value === state[key])?.[1] ?? items[0][1];
  return '<label for="' + key + '">' + label + '</label><span class="sd-wrap"><select id="' + key +
    '" name="' + key + '" hidden' + disabled(off) + '>' + items.map(([value, name]) =>
    '<option value="' + escape(value) + '"' + (state[key] === value ? " selected" : "") + '>' +
    escape(name) + '</option>').join("") + '</select><button type="button" class="sd-trigger">' + escape(text) + '</button></span>';
}

export function addressEnabled(state) {
  return state.voterType === "form6" || Boolean(state.MainContent_chkEpicSelfDecl || state.MainContent_chkEpicAsstDecl);
}

export function selects(state, withhold) {
  const off = !addressEnabled(state);
  const district = state.MainContent_ddlDistrict;
  const tehsil = state.MainContent_ddlTehsil;
  const block = state.MainContent_ddlBlock;
  const sector = state.MainContent_ddlSector;
  return [
    options(state, "ddlDistrict", "District", [["D1", "आगरा"], ["D2", "लखनऊ"]], off),
    options(state, "ddlTehsil", "Tehsil", withhold ? [] :
      district ? [["T1", "Demo Tehsil"]] : [["OLD", "Demo Tehsil"]], off || withhold),
    options(state, "ddlBlock", "Block", tehsil === "T1" ? [["B1", "Demo Block"]] : [], off || !tehsil),
    options(state, "ddlVillage", "Village", block ? [["V1", "फ़र्ज़ी   गाँव"]] : [], off || !block),
    options(state, "ddlSector", "Sector", [["S1", "सेवा एवं तकनीकी क्षेत्र"], ["S2", "कृषि"]], off),
    options(state, "ddlVyavsay", "Business", sector ? [["W1", "Demo Repairs"]] : [], off || !sector)
  ].join("\n");
}

export function formHtml(state, { assisted, optionsMissing, extraField }) {
  const off = !addressEnabled(state);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>CM-KAMAL imitation form</title>
  <style>
    body { max-width: 760px; margin: 1rem auto; padding: 0 1rem; font: 16px system-ui; }
    fieldset { margin: .8rem 0; } label { display: inline-block; margin: .25rem; }
    .sd-wrap { display: inline-block; margin-right: .7rem; }
    [hidden] { display: none !important; }
  </style>
  <script defer src="/fixture-client.js"></script>
</head>
<body>
  <h1>CM-KAMAL imitation form</h1>
  <form method="post" autocomplete="off" id="application" data-assisted="${assisted}">
    ${extraField ? '<label>Extra details <input id="extra"></label><label>Disabled extra <input disabled></label>' +
      '<div class="sd-wrap"><input aria-label="Widget search" type="search"></div>' : ""}
    ${assisted ? '<fieldset id="helper"><legend>Helper Aadhaar</legend>' +
      input(state, "txtAsstAadhaar", "Helper Aadhaar") + '<button type="button" id="helper-complete">Complete helper section</button></fieldset>' : ""}
    <fieldset><legend>Aadhaar</legend>
      ${input(state, "txtAadhaar", "Aadhaar", { type: "password", max: 12, off: assisted && !state.helperComplete })}
      ${input(state, "chkAadhaarConsent", "Applicant consent", { type: "checkbox" })}
      <button id="send-otp" name="action" value="send-otp">Send OTP</button>
      ${state.otpSent ? input(state, "txtAadhaarOtp", "OTP", { type: "password" }) : ""}
    </fieldset>
    <fieldset id="voter" ${disabled(!state.otpVerified)}><legend>Voter</legend>
      ${radios(state, "voterType", [
        ["rblEpicAvailable_0", "epic", "EPIC"], ["rblEpicAvailable_1", "form6", "Form-6"],
        ["rblEpicAvailable_2", "neither", "Neither"]
      ], false, true)}
      <div id="epic-controls" ${state.voterType === "epic" ? "" : "hidden"}>
        ${input(state, "txtEpic", "EPIC number", { bare: true, max: 17, off: state.voterType !== "epic" })}
        <button type="button" id="verify-epic">Verify EPIC</button>
        <div id="voter-details"></div>
      </div>
      <div id="form6-controls" ${state.voterType === "form6" ? "" : "hidden"}>
        ${input(state, "txtEpicApprovalNo", "Form-6 number", { max: 24, off: state.voterType !== "form6" })}
        <button type="button" id="form6-done">Finish Form-6 prompt</button>
      </div>
      <template id="verified-details">${input(state, "txtEpicBoothNo", "Booth number")}
        ${input(state, "txtEpicVoterSerialNo", "Serial number")}
        ${input(state, assisted ? "chkEpicAsstDecl" : "chkEpicSelfDecl", "Voter declaration", { type: "checkbox" })}
      </template>
      <input type="hidden" name="epicVerified" value="${state.epicVerified ? "yes" : ""}">
      <input type="hidden" name="otpVerified" value="${state.otpVerified ? "yes" : ""}">
    </fieldset>
    <fieldset id="address" ${disabled(off)}><legend>Address and details</legend>
      ${radios(state, "area", [["rbRural", "rural", "Rural"], ["rbUrban", "urban", "Urban"]])}
      <div id="dependent-selects">${selects(state, optionsMissing)}</div>
      <div id="urban" ${state.area === "urban" ? "" : "hidden"}>${input(state, "txtCity", "City")} ${input(state, "txtWard", "Ward")}</div>
      ${radios(state, "marital", [
        ["rbMarried", "married", "Married"], ["rbUnmarried", "unmarried", "Unmarried"],
        ["rbtalakshuda", "divorced", "Divorced"], ["rbVidhwa", "widowed", "Widowed"]
      ])}
      ${radios(state, "category", [
        ["RadioButton1", "general", "General"], ["RadioButton3", "obc", "OBC"],
        ["RadioButton4", "sc", "SC"], ["RadioButton5", "st", "ST"], ["RadioButton2", "ews", "EWS"]
      ])}
    </fieldset>
    <fieldset id="confirm" ${disabled(off)}><legend>Applicant declarations and confirmation</legend>
      ${declarationIds.map((id, index) => input(state, id, "Declaration " + (index + 1), { type: "checkbox" })).join("")}
      ${input(state, "txtConfirmName", "Applicant name")}
      ${input(state, "txtConfirmMobile", "Mobile", { type: "tel" })}
      ${input(state, "txtConfirmMobileReenter", "Re-enter mobile", { type: "tel" })}
      ${input(state, "txtAltMobile", "Alternate mobile", { type: "tel" })}
      ${input(state, "txtAltMobileReenter", "Re-enter alternate mobile", { type: "tel" })}
      ${input(state, "txtCaptcha", "Captcha")}
      <p id="form-message" role="status"></p>
    </fieldset>
    <button type="button" id="save-draft">Save draft</button>
    <button type="button" id="reset">Reset</button>
    <button type="button" id="submit">Submit</button>
  </form>
</body>
</html>`;
}
