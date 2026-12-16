import { listOptions } from "../../src/data/options.js";

const prefix = "MainContent_";
const publicPrefix = "ctl00$MainContent$";
const sectors = await listOptions("cm-kamal", "sector");
const businesses = new Map(await Promise.all(sectors.map(async ({ code }) =>
  [code, await listOptions("cm-kamal", "business", { sector: code })])));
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

function options(state, id, label, choices, off, namePrefix = prefix) {
  const key = prefix + id;
  const items = [["0", "--कोई एक चयन करे--"], ...choices];
  const text = items.find(([value]) => value === state[key])?.[1] ?? items[0][1];
  return '<label for="' + key + '">' + label + '</label><span class="sd-wrap"><select id="' + key +
    '" name="' + namePrefix + id + '" hidden' + disabled(off) + '>' + items.map(([value, name]) =>
    '<option value="' + escape(value) + '"' + (state[key] === value ? " selected" : "") + '>\r\n\t\t' +
    escape(name) + '</option>').join("") + '</select><button type="button" class="sd-trigger">' + escape(text) + '</button></span>';
}

export function addressEnabled(state) {
  return state.voterType === "form6" || Boolean(state.MainContent_chkEpicSelfDecl || state.MainContent_chkEpicAsstDecl);
}

function addressLists(state, withhold = false) {
  const urban = state.area === "urban";
  const town = state.urbanType === "town";
  const corporation = state.urbanType === "corporation";
  const district = state.MainContent_ddlDistrict;
  const tehsil = state.MainContent_ddlTehsil;
  const block = state.MainContent_ddlBlock;
  const districts = [["D1", "आगरा"], ["D2", "लखनऊ"], ["198", "भदोही"]];
  return [
    ["ddlDistrict", "District", urban && !town && !corporation ? [] : corporation ? districts.slice(0, 2) : districts],
    ["ddlTehsil", "Tehsil", withhold ? [] : district === "198"
      ? [["997", "भदोही"], ["998", "ज्ञानपुर"], ["999", "औराई्"]]
      : district ? [["T1", "नमूना तहसील"]] : urban ? [] : [["OLD", "नमूना तहसील"]]],
    ...(!urban || town ? [["ddlBlock", town ? "Town body" : "Block", tehsil
      ? town ? [["UL1", "नगर पंचायत देवगाँव"]] : [["B1", "नमूना ब्लॉक"]] : []]] : []),
    ...(!urban || corporation ? [["ddlVillage", corporation ? "Ward" : "Village", corporation
      ? tehsil ? [["WA1", "01 लहरतारा"]] : []
      : block ? district === "198" ? [
        ["V1", "सुरहन"], ["V2", "रामपुर"], ["V3", "रामपुर"],
        ...Array.from({ length: 21 }, (_, index) => ["X" + index, "नमूना गाँव " + (index + 1)])
      ] : [["V1", "फ़र्ज़ी   गाँव"]] : []]] : [])
  ];
}

export function selects(state, withhold) {
  const off = !addressEnabled(state);
  const industry = industries(state);
  return [
    state.area === "urban" ? radios(state, "urbanType", [
      ["rbNagarNigam", "corporation", "City corporation"], ["rbNagarPalika", "town", "Town"]
    ]) : "",
    ...addressLists(state, withhold).map(([id, label, choices]) => options(state, id, label, choices, off || !choices.length)),
    ...industry.map(([id, label, choices]) => options(state, id, label, choices, off || !choices.length))
  ].join("\n");
}

function industries(state) {
  return [
    ["ddlSector", "Sector", sectors.map(({ code, hi }) => [code, hi])],
    ["ddlVyavsay", "Business", (businesses.get(state.MainContent_ddlSector) ?? []).map(({ code, hi }) => [code, hi])]
  ];
}

export function publicForm(state, version) {
  return '<form method="post" action="' + path + '">' +
    '<input type="hidden" name="__VIEWSTATE" value="ticket&amp;' + version + '">' +
    '<input value="event-' + version + '" name="__EVENTVALIDATION" type="hidden">' +
    '<input type="hidden" name="PrivatePageField" value="LEAK-ME-NEVER">' +
    '<input name="ctl00$MainContent$txtAadhaar" value="000011112222">' +
    radios({ [publicPrefix + "area"]: state.area === "urban" ? "rbUrban" : "rbRural" },
      publicPrefix + "area", [["rbRural", "rbRural", "Rural"], ["rbUrban", "rbUrban", "Urban"]]) +
    (state.area === "urban" ? radios({
      [publicPrefix + "urbanType"]: { corporation: "rbNagarNigam", town: "rbNagarPalika" }[state.urbanType]
    }, publicPrefix + "urbanType", [["rbNagarNigam", "rbNagarNigam", "Corporation"], ["rbNagarPalika", "rbNagarPalika", "Town"]]) : "") +
    [...addressLists(state), ...industries(state)].map(([id, label, choices]) =>
      options(state, id, label, choices[0]?.[0] === "OLD" ? [] : choices,
        !choices.length || choices[0][0] === "OLD", publicPrefix)).join("") + "</form>";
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
