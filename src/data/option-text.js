(() => {
  const BharDo = globalThis.BharDo ??= {};
  const hindi = /\p{Script=Devanagari}/u;
  const normalText = (value) => value.normalize("NFC").replace(/\s+/gu, " ").trim();
  const romanKey = (value) => value.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ndash: "–", mdash: "—" };
  function decodeEntities(text) {
    return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
      const key = code.toLowerCase();
      if (!key.startsWith("#")) return Object.hasOwn(entities, key) ? entities[key] : entity;
      const number = key[1] === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : entity;
    });
  }
  const bilingual = (value) => Boolean(value && typeof value === "object" &&
    typeof value.hi === "string" && value.hi.trim() &&
    typeof value.en === "string" && value.en.trim() && !hindi.test(value.en));

  const consonants = {
    क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "ng", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "ny",
    ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n",
    प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", व: "v",
    श: "sh", ष: "sh", स: "s", ह: "h", ळ: "l", "ड़": "r", "ढ़": "rh", "फ़": "f",
    "ज़": "z", "क़": "q", "ख़": "kh", "ग़": "gh", "ज्ञ": "gy", "क्ष": "ksh", "श्र": "shr"
  };
  const vowels = {
    अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au",
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "ai",
    "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e", ऑ: "o", "ं": "n", "ँ": "n", "ः": "h"
  };
  const placeSpellings = new Map([
    ["सुरहन", "Surhan"], ["ज्ञानपुर", "Gyanpur"], ["औराई्", "Aurai"], ["औराई", "Aurai"],
    ["लहरतारा", "Lahartara"], ["रामपुर", "Rampur"], ["देवगाँव", "Devgaon"],
    ["नगर", "Nagar"], ["पुर", "Pur"], ["गाँव", "Gaon"], ["गांव", "Gaon"]
  ]);

  function latinWord(word) {
    if (placeSpellings.has(word)) return placeSpellings.get(word);
    const ending = ["पुरवा", "नगर", "पुर", "गंज", "गढ़", "गाँव", "गांव"]
      .find((suffix) => word.length > suffix.length && word.endsWith(suffix));
    if (ending) return latinWord(word.slice(0, -ending.length)) + latinWord(ending).toLowerCase();
    const tokens = word.match(/ज्ञ|क्ष|श्र|.़|./gu) ?? [];
    let latin = "";
    let inherent = false;
    for (const token of tokens) {
      if (Object.hasOwn(consonants, token)) {
        if (inherent) latin += "a";
        latin += consonants[token];
        inherent = true;
      } else if (token === "्") {
        inherent = false;
      } else if (Object.hasOwn(vowels, token)) {
        if (inherent && /^[ंँः]$/u.test(token)) latin += "a";
        latin += vowels[token];
        inherent = false;
      } else if (/^[०-९]$/u.test(token)) {
        latin += String(token.charCodeAt(0) - 0x0966);
        inherent = false;
      }
    }
    return latin.charAt(0).toUpperCase() + latin.slice(1);
  }

  function transliterate(text) {
    return text.normalize("NFC").replace(/[\u0900-\u097f]+/gu, latinWord);
  }

  function placeOption(hi, code) {
    return { code, hi, en: transliterate(hi) || "Option " + code };
  }

  function matchStored(options, stored, code, useLabels = false) {
    const wanted = bilingual(stored) ? stored.hi : typeof stored === "string" ? stored : "";
    if (!wanted.trim()) return [];
    const sameHindi = options.filter(({ hi }) => normalText(hi) === normalText(wanted));
    if (sameHindi.length) {
      const sameCode = code ? sameHindi.filter((option) => option.code === code) : [];
      return sameCode.length ? sameCode : sameHindi;
    }
    if (bilingual(stored) || hindi.test(wanted)) return [];
    const key = romanKey(wanted);
    if (!key) return [];
    return options.filter((option) => {
      const names = useLabels ? [option.en, ...(option.aliases ?? [])]
        : [transliterate(option.hi)];
      return names.some((name) => romanKey(name) === key);
    });
  }

  function spellingKey(value) {
    const key = romanKey(value);
    return key.charAt(0) + key.slice(1).replace(/[aeiouh]/g, "").replace(/(.)\1+/g, "$1");
  }

  function near(a, b) {
    if (a.length < 4 || Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
    if (a.length === b.length) return [...a].filter((letter, index) => letter !== b[index]).length <= 1;
    const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
    const offset = [...shorter].findIndex((letter, index) => letter !== longer[index]);
    return offset === -1 || shorter.slice(offset) === longer.slice(offset + 1);
  }

  function searchOptions(options, query) {
    const text = normalText(query).toLowerCase();
    if (!text) return options;
    const key = romanKey(text);
    if (hindi.test(text) || !key) return options.filter(({ hi }) => normalText(hi).toLowerCase().includes(text));
    const spelling = spellingKey(text);
    const groups = [[], [], []];
    for (const option of options) {
      const names = [option.en, ...(option.aliases ?? [])];
      if (names.some((name) => romanKey(name) === key)) groups[0].push(option);
      else if (names.some((name) => romanKey(name).includes(key))) groups[1].push(option);
      else if (names.some((name) => near(key, romanKey(name)) ||
          (key.length >= 4 && spelling.length >= 3 && spelling === spellingKey(name)))) groups[2].push(option);
    }
    return groups.flat();
  }

  function obviousOption(options, stored, code) {
    const exact = matchStored(options, stored, code, true);
    if (exact.length) return exact.length === 1 ? exact[0] : undefined;
    if (typeof stored !== "string" || hindi.test(stored)) return undefined;
    const key = romanKey(stored);
    const candidates = options.filter(({ en }) => near(key, romanKey(en)) ||
      (key.length >= 4 && spellingKey(key).length >= 3 && spellingKey(key) === spellingKey(en)));
    return candidates.length === 1 ? candidates[0] : undefined;
  }

  const conditions = (step) => Array.isArray(step.when) ? step.when : step.when ? [step.when] : [];
  const appliesTo = (step, get) => conditions(step).every(({ path, equals }) => get(path) === equals);
  const codePath = (workflow, key) => "forms." + workflow.id + ".codes." + key;
  BharDo.optionTools = {
    normalText, bilingual, transliterate, placeOption, matchStored, searchOptions, obviousOption, decodeEntities,
    conditions, appliesTo, codePath
  };
})();
