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
  const districts = `आगरा|Agra
अलीगढ़|Aligarh
अम्बेडकर नगर|Ambedkar Nagar
अमेठी|Amethi
अमरोहा|Amroha
औरैया|Auraiya
अयोध्या|Ayodhya|Faizabad
आजमगढ़|Azamgarh
बदायूं|Badaun|Budaun
बागपत|Baghpat|Bagpat
बलिया|Ballia
बलरामपुर|Balrampur
बाँदा|Banda
बाराबंकी|Barabanki
बरेली|Bareilly
बस्ती|Basti
बहराइच|Bahraich
भदोही|Bhadohi
बिजनौर|Bijnor
बुलन्दशहर|Bulandshahr
चंदौली|Chandauli
चित्रकूट|Chitrakoot
देवरिया|Deoria
एटा|Etah
इटावा|Etawah
फर्रूखाबाद|Farrukhabad
फतेहपुर|Fatehpur
फ़िरोज़ाबाद|Firozabad
गौतम बुद्ध नगर|Gautam Buddha Nagar|Gautam Budh Nagar
गाजियाबाद|Ghaziabad
गाज़ीपुर|Ghazipur
गोंडा|Gonda
गोरखपुर|Gorakhpur
हमीरपुर|Hamirpur
हापुड़|Hapur
हरदोई|Hardoi
हाथरस|Hathras
जालौन|Jalaun
जौनपुर|Jaunpur
झांसी|Jhansi
कन्नौज|Kannauj
कानपुर देहात|Kanpur Dehat
कानपुर नगर|Kanpur Nagar|Kanpur
कासगंज|Kasganj
कौशाम्बी|Kaushambi
खीरी|Kheri|Lakhimpur Kheri
कुशी नगर|Kushinagar|Kushi Nagar
ललितपुर|Lalitpur
लखनऊ|Lucknow
महाराजगंज|Maharajganj
महोबा|Mahoba
मैनपुरी|Mainpuri
मथुरा|Mathura
मऊ|Mau
मेरठ|Meerut
मिर्ज़ापुर|Mirzapur
मुरादाबाद|Moradabad
मुजफ्फर नगर|Muzaffarnagar|Muzaffar Nagar
पीलीभीत|Pilibhit
प्रतापगढ़|Pratapgarh
प्रयागराज|Prayagraj|Allahabad
रायबरेली|Raebareli|Rae Bareli
रामपुर|Rampur
सहारनपुर|Saharanpur
सम्भल|Sambhal
संत कबीर नगर|Sant Kabir Nagar
शाहजहाँपुर|Shahjahanpur
शामली|Shamli
श्रावस्ती|Shravasti|Shrawasti
सिद्धार्थ नगर|Siddharth Nagar|Siddharthnagar
सीतापुर|Sitapur
सोनभद्र|Sonbhadra
सुल्तानपुर|Sultanpur
उन्नाव|Unnao
वाराणसी|Varanasi|Banaras`.split("\n").map((line) => {
    const [text, ...aliases] = line.split("|");
    return { text, aliases };
  });
  const sectors = `कृषि
एमएसएमई एवं स्थानीय कारीगरी
सेवा एवं तकनीकी क्षेत्र
खाद्य प्रसंस्करण एवं सूखे खाद्य पदार्थ
स्नैक्स, बेकरी एवं रेडी-टू-ईट
खाद्य सेवाएँ एवं स्ट्रीट वेंडिंग
डेयरी एवं ताज़ा खाद्य व्यापार
कृषि, बागवानी एवं नर्सरी
पशुपालन, कुक्कुट पालन एवं संबद्ध व्यापार
सिलाई, वस्त्र एवं परिधान
हस्तशिल्प, उपहार एवं सजावटी उत्पाद
सौंदर्य एवं व्यक्तिगत देखभाल
सफ़ाई, स्वच्छता एवं गृह देखभाल
कागज़, पैकेजिंग एवं पर्यावरण-अनुकूल उत्पाद
खुदरा एवं ग्रामीण वितरण
अन्य`.split("\n").map((text) => ({ text }));
  const declarations = ["chkD1", "chkD2", "chkD3", "chkD4", "CheckBox1", "chkD6", "chkD5", "CheckBox2"].map(main);
  const voterDeclarations = ["[id$=chkEpicSelfDecl]", "[id$=chkEpicAsstDecl]"];
  const address = (id, label, targetId, extra) =>
    field("select", id, label, "Address", "address.current." + id, target(targetId), extra);

  BharDo.workflow = {
    id: "cm-kamal",
    label: "CM-KAMAL application",
    origin: "https://cmkamal.up.gov.in",
    path: "/Apply/Aavedan.aspx",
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
      address("district", "District", "ddlDistrict", { options: districts }),
      address("tehsil", "Tehsil", "ddlTehsil", { when: rural, dependsOn: "district" }),
      address("block", "Block", "ddlBlock", { when: rural, dependsOn: "tehsil" }),
      address("village", "Village", "ddlVillage", { when: rural, dependsOn: "block" }),
      human("urban-address", "Urban address", "Address", "Choose the remaining urban address fields on the form, then choose Continue.", {
        when: urban
      }),
      radio("marital", "Marital status", "Details", "maritalStatus", {
        married: "rbMarried", unmarried: "rbUnmarried", divorced: "rbtalakshuda", widowed: "rbVidhwa"
      }),
      radio("category", "Category", "Details", "category", {
        general: "RadioButton1", obc: "RadioButton3", sc: "RadioButton4", st: "RadioButton5", ews: "RadioButton2"
      }),
      field("select", "sector", "Sector", "Details", "forms.cm-kamal.sector", target("ddlSector"), { options: sectors }),
      field("select", "business", "Business", "Details", "forms.cm-kamal.business", target("ddlVyavsay"), {
        dependsOn: "sector"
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
          terminal: true, covers: ["input[id*=captcha i]", "input[name*=captcha i]"]
      })
    ]
  };
})();
