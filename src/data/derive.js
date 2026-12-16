const nameParts = ["firstName", "middleName", "lastName"];
const addressParts = [
  "house", "street", "landmark", "village", "gramPanchayat", "block",
  "city", "ward", "tehsil", "district", "state", "pincode"
];
const months = [
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december"
];

const trim = (value) => typeof value === "string" ? value.trim() : "";
const join = (object, keys, separator) => keys.map((key) => trim(object?.[key])).filter(Boolean).join(separator);
const addressLine = (address) => addressParts.map((part) => {
  const value = address?.[part];
  return typeof value === "string" ? trim(value) : trim(value?.en) || trim(value?.hi);
}).filter(Boolean).join(", ");
export const fullName = (value) => typeof value === "string" ? value.trim() : join(value, nameParts, " ");

export function monthNumber(value) {
  const text = trim(value).toLowerCase().replace(/\.$/, "");
  if (/^\d{1,2}$/.test(text) && Number(text) >= 1 && Number(text) <= 12) return text.padStart(2, "0");
  const index = months.findIndex((month) => month === text || month.slice(0, 3) === text);
  return index >= 0 ? String(index + 1).padStart(2, "0") : text === "sept" ? "09" : undefined;
}

export function dateParts(value) {
  const { dd, mm: month, yy } = value ?? {};
  const mm = /^\d$/.test(month) ? undefined : monthNumber(month);
  if (typeof dd !== "string" || !/^\d{2}$/.test(dd) || !mm ||
      typeof yy !== "string" || !/^\d{4}$/.test(yy) || yy === "0000") return undefined;
  const date = new Date(yy + "-" + mm + "-" + dd + "T00:00:00Z");
  if (date.getUTCFullYear() !== Number(yy) ||
      date.getUTCMonth() + 1 !== Number(mm) || date.getUTCDate() !== Number(dd)) return undefined;
  return { dd, mm, yy };
}

export function parseDate(input) {
  const parts = input.trim().match(/^(\d{1,2})[\s/-]+([\da-z.]+)[\s/-]+(\d{4})$/i);
  if (!parts) return undefined;
  const [, day, month, yy] = parts;
  return dateParts({ dd: day.padStart(2, "0"), mm: monthNumber(month), yy });
}

function facts(record, getter) {
  return [["profile", record], ...Object.entries(record.documents ?? {})]
    .map(([source, object]) => ({ source, value: getter(object) }))
    .filter(({ value }) => value);
}

function dateText(value, keys, separator) {
  const date = dateParts(value);
  return date && keys.map((key) => date[key]).join(separator);
}

function age(record, today) {
  const dob = dateParts(record.dob);
  if (!dob) return undefined;
  const { dd, mm, yy } = dob;
  const birthdayAhead = today.getMonth() + 1 < Number(mm) ||
    (today.getMonth() + 1 === Number(mm) && today.getDate() < Number(dd));
  const years = today.getFullYear() - Number(yy) - Number(birthdayAhead);
  return years >= 0 ? String(years) : undefined;
}

const spouseApplies = (record) => record.gender === "female" && ["married", "widowed"].includes(record.maritalStatus);
const permanentIsCurrent = (record) => record.address?.permanent?.sameAsCurrent === "yes";
const addressFacts = (which) => addressParts.map((part) => ({ path: "address." + which + "." + part, optional: true }));
const identityFacts = (kind) => (record) => [
  kind, ...Object.keys(record.documents ?? {}).map((source) => "documents." + source + "." + kind)
];

export const derivedValues = {
  fullName: { needs: ["name"], get: (record) => fullName(record.name) },
  fullNameHindi: { needs: ["nameHindi"], get: (record) => fullName(record.nameHindi) },
  fatherName: { needs: ["family.father"], get: (record) => fullName(record.family?.father) },
  motherName: { needs: ["family.mother"], get: (record) => fullName(record.family?.mother) },
  spouseName: { needs: ["family.spouse"], get: (record) => fullName(record.family?.spouse) },
  fatherOrHusbandName: {
    needs: (record) => ["gender", "maritalStatus", spouseApplies(record) ? "family.spouse" : "family.father"],
    get: (record) => fullName(spouseApplies(record) ? record.family?.spouse : record.family?.father)
  },
  dobSlash: { needs: ["dob"], get: (record) => dateText(record.dob, ["dd", "mm", "yy"], "/") },
  dobDash: { needs: ["dob"], get: (record) => dateText(record.dob, ["dd", "mm", "yy"], "-") },
  dobIso: { needs: ["dob"], get: (record) => dateText(record.dob, ["yy", "mm", "dd"], "-") },
  age: { needs: ["dob"], get: age },
  names: { needs: identityFacts("name"), get: (record) => facts(record, (object) => fullName(object?.name)) },
  dobs: { needs: identityFacts("dob"), get: (record) => facts(record, (object) => dateText(object?.dob, ["yy", "mm", "dd"], "-")) },
  aadhaarMobile: {
    needs: ["documents.aadhaar.mobile", "contact.mobile"], alternative: true,
    get: (record) => trim(record.documents?.aadhaar?.mobile) || trim(record.contact?.mobile)
  },
  currentAddressLine: {
    needs: addressFacts("current"),
    get: (record) => addressLine(record.address?.current)
  },
  permanentAddressLine: {
    needs: (record) => addressFacts(permanentIsCurrent(record) ? "current" : "permanent"),
    get: (record) => addressLine(permanentIsCurrent(record) ? record.address?.current : record.address?.permanent)
  },
  voterIdType: {
    needs: ["documents.voter.epicNumber", "documents.voter.form6Number"], alternative: true,
    get: (record) => trim(record.documents?.voter?.epicNumber) ? "epic"
      : trim(record.documents?.voter?.form6Number) ? "form6" : undefined
  }
};

export function derivationNeeds(path, record) {
  if (!path?.startsWith("derived.")) return undefined;
  const definition = derivedValues[path.slice("derived.".length)];
  if (!definition) return undefined;
  return {
    needs: typeof definition.needs === "function" ? definition.needs(record) : definition.needs,
    alternative: definition.alternative
  };
}

export function derive(record, today = new Date()) {
  const derived = Object.entries(derivedValues)
    .map(([key, definition]) => [key, definition.get(record, today)])
    .filter(([, value]) => value !== "" && value !== undefined);
  return { ...record, derived: Object.fromEntries(derived) };
}
