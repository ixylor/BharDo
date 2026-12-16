// This file is loaded as a classic script in the form and as a side-effect import elsewhere.
(() => {
  const BharDo = globalThis.BharDo ??= {};
  const main = (id) => "#MainContent_" + id;
  const when = (path, equals) => ({ path, equals });
  const target = (id) => [main(id)];
  const field = (type, id, label, section, value, targets, extra = {}) =>
    ({ type, id, label, section, value, target: targets, ...extra });
  const human = (id, label, section, instruction, extra = {}) =>
    ({ type: "human", id, label, section, instruction, ...extra });
  const radio = (id, label, section, value, ids, extra) =>
    field("radio", id, label, section, value, [], {
      options: Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, [main(id)]])),
      ...extra
    });
  const epic = when("derived.voterIdType", "epic");
  const form6 = when("derived.voterIdType", "form6");
  const rural = when("address.current.area", "rural");
  const urban = when("address.current.area", "urban");
  const town = [urban, when("address.current.urbanType", "town")];
  const corporation = [urban, when("address.current.urbanType", "corporation")];
  const declarations = ["chkD1", "chkD2", "chkD3", "chkD4", "CheckBox1", "chkD6", "chkD5", "CheckBox2"].map(main);
  const voterDeclarations = ["[id$=chkEpicSelfDecl]", "[id$=chkEpicAsstDecl]"];
  const address = (id, label, targetId, extra) =>
    field("select", id, label, "Address", "address.current." + (id === "townBody" ? "city" : id),
      target(targetId), { list: id, ...extra });

  BharDo.workflow = {
    id: "cm-kamal",
    clears: {
      area: ["urbanType", "district", "tehsil", "block", "village", "townBody", "ward"],
      urbanType: ["district", "tehsil", "block", "village", "townBody", "ward"],
      district: ["tehsil", "block", "village", "townBody", "ward"],
      tehsil: ["block", "village", "townBody", "ward"],
      block: ["village"],
      sector: ["business"]
    },
    steps: [
      human("helper", "Helper Aadhaar", "Helper", "Complete the helper Aadhaar section on the form, then choose Continue.", {
        presentWhen: main("txtAsstAadhaar")
      }),
      field("text", "aadhaar", "Aadhaar number", "Aadhaar", "documents.aadhaar.number", target("txtAadhaar"), {
        format: "aadhaar", maxLength: 12
      }),
      human("aadhaar-otp", "Aadhaar consent and OTP", "Aadhaar",
        "Have the applicant give consent. Send the OTP, enter it on the form, then choose Continue.", {
          covers: ["input[id*=otp i]", "input[name*=otp i]", "input[id*=consent i]"]
        }),
      radio("voter-type", "Voter document type", "Voter", "derived.voterIdType", {}, {
        options: { epic: ["#rblEpicAvailable_0"], form6: ["#rblEpicAvailable_1"] }
      }),
      field("text", "epic", "EPIC number", "Voter", "documents.voter.epicNumber", ["#txtEpic"], {
        when: epic, format: "epic", maxLength: 17
      }),
      human("epic-verify", "Verify EPIC", "Voter", "Press Verify on the form and wait for the voter details.", {
        when: epic, doneWhen: { any: ["[id$=txtEpicBoothNo]", "[id$=chkEpicSelfDecl]", "[id$=chkEpicAsstDecl]"] }
      }),
      field("text", "booth", "EPIC booth number", "Voter", "documents.voter.boothNumber", ["[id$=txtEpicBoothNo]"], {
        when: epic, optional: true
      }),
      field("text", "serial", "Voter serial number", "Voter", "documents.voter.serialNumber", ["[id$=txtEpicVoterSerialNo]"], {
        when: epic, optional: true
      }),
      human("voter-declaration", "Voter declaration", "Voter",
        "Check the voter details and have the applicant tick the voter declaration.", {
          when: epic, covers: voterDeclarations, doneWhen: { enabled: main("ddlDistrict") }
        }),
      field("text", "form6", "Form-6 number", "Voter", "documents.voter.form6Number", target("txtEpicApprovalNo"), {
        when: form6, format: "number", maxLength: 24
      }),
      human("form6-popup", "Form-6 prompt", "Voter", "Finish the Form-6 prompt on the form, then choose Continue.", {
        when: form6
      }),
      radio("area", "Area", "Address", "address.current.area", { rural: "rbRural", urban: "rbUrban" }),
      radio("urbanType", "Urban type", "Address", "address.current.urbanType",
        { corporation: "rbNagarNigam", town: "rbNagarPalika" }, { when: urban }),
      address("district", "District", "ddlDistrict", { dependsOn: { urban: "urbanType" } }),
      address("tehsil", "Tehsil", "ddlTehsil", { dependsOn: "district" }),
      address("block", "Block", "ddlBlock", { when: rural, dependsOn: "tehsil" }),
      address("village", "Village", "ddlVillage", { when: rural, dependsOn: "block" }),
      address("townBody", "Town body", "ddlBlock", { when: town, dependsOn: "tehsil" }),
      address("ward", "Ward", "ddlVillage", { when: corporation, dependsOn: "tehsil" }),
      radio("marital", "Marital status", "Details", "maritalStatus", {
        married: "rbMarried", unmarried: "rbUnmarried", divorced: "rbtalakshuda", widowed: "rbVidhwa"
      }),
      radio("category", "Category", "Details", "category", {
        general: "RadioButton1", obc: "RadioButton3", sc: "RadioButton4", st: "RadioButton5", ews: "RadioButton2"
      }),
      field("select", "sector", "Sector", "Details", "forms.cm-kamal.sector", target("ddlSector"), { list: "sector" }),
      field("select", "business", "Business", "Details", "forms.cm-kamal.business", target("ddlVyavsay"), {
        list: "business", dependsOn: "sector"
      }),
      human("declarations", "Applicant declarations", "Declarations", "Have the applicant read and tick all eight declarations.", {
        mismatchInstruction: "The Aadhaar and voter names differ. Pay particular attention to declaration 7.",
        covers: declarations, doneWhen: { checked: declarations }
      }),
      field("text", "confirm-name", "Applicant name", "Confirmation", undefined, target("txtConfirmName"), {
        choice: "name", prefer: "aadhaar"
      }),
      field("text", "mobile", "Aadhaar mobile", "Confirmation", "derived.aadhaarMobile", target("txtConfirmMobile"), { format: "mobile" }),
      field("text", "mobile-again", "Re-enter Aadhaar mobile", "Confirmation", "derived.aadhaarMobile",
        target("txtConfirmMobileReenter"), { format: "mobile" }),
      field("text", "alt-mobile", "Alternate mobile", "Confirmation", "contact.alternateMobile",
        target("txtAltMobile"), { format: "mobile", optional: true }),
      field("text", "alt-again", "Re-enter alternate mobile", "Confirmation", "contact.alternateMobile",
        target("txtAltMobileReenter"), { format: "mobile", optional: true }),
      human("submit", "Review and submit", "Submission",
        "Type the captcha, review the application and submit it yourself. Choose Finish when you are done.", {
          terminal: true, focusOnWait: true, covers: ["input[id*=captcha i]", "input[name*=captcha i]"]
      })
    ]
  };
  (BharDo.workflows ??= {})[BharDo.workflow.id] = BharDo.workflow;
})();
