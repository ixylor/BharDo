(() => {
  const BharDo = globalThis.BharDo ??= {};
  const hindi = /\p{Script=Devanagari}/u;
  const cleanLabel = (value) => value.replace(/\p{White_Space}+/gu, " ").replace(/^ | $/g, "");
  // A few live names show brackets as literal "&#40;" text because the site encodes them twice.
  const decodeDigits = (value) => value.replace(/&#(\d{2,5});/g, (_, code) => String.fromCodePoint(Number(code)));
  const normalText = (value) => cleanLabel(decodeDigits(value).normalize("NFC")).trim();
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
    प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ऱ: "r", ल: "l", व: "v",
    श: "sh", ष: "sh", स: "s", ह: "h", ळ: "l", "ड़": "r", "ढ़": "rh", "फ़": "f",
    "ज़": "z", "क़": "q", "ख़": "kh", "ग़": "gh", "ज्ञ": "gy", "क्ष": "ksh", "श्र": "shr"
  };
  const vowels = {
    अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au",
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "ai",
    "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e", ऑ: "o"
  };
  const marks = { "ं": "n", "ँ": "n", "ः": "h" };
  const placeSuffixes = ["पुरवा", "नगर", "पुर", "गंज", "गढ़", "गाँव", "गांव", "घटी", "पट्टी"];

  function latinWord(word) {
    if (word === "गाँव" || word === "गांव") return "Gaon";
    if (word === "फतेह") return "Fateh";
    // Apply schwa deletion within each part of a compound place name.
    const ending = placeSuffixes.find((suffix) => word.length > suffix.length && word.endsWith(suffix));
    if (ending) return latinWord(word.slice(0, -ending.length)) + latinWord(ending).toLowerCase();
    const tokens = word.match(/ज्ञ|क्ष|श्र|.़|./gu) ?? [];
    const sounds = [];
    const schwa = { text: "a", type: "vowel" };
    for (const token of tokens) {
      if (Object.hasOwn(consonants, token)) {
        sounds.push({ text: consonants[token], type: "consonant" }, schwa);
      } else if (token === "्") {
        if (sounds.at(-1) === schwa) sounds.pop();
      } else if (Object.hasOwn(vowels, token)) {
        if (sounds.at(-1) === schwa) sounds.pop();
        sounds.push({ text: vowels[token], type: "vowel" });
      } else if (Object.hasOwn(marks, token)) {
        sounds.push({ text: marks[token], type: "mark" });
      }
    }
    if (sounds.at(-1) === schwa) sounds.pop();
    // Delete an inherent vowel in VC_CV, starting at the end. A deletion
    // changes which vowels are available to license the next one.
    for (let i = sounds.length - 3; i >= 2; i--) {
      if (sounds[i] === schwa && sounds[i - 2].type === "vowel" &&
          sounds[i - 1].type === "consonant" && sounds[i + 1].type === "consonant" &&
          sounds[i + 2].type === "vowel") sounds.splice(i, 1);
    }
    const latin = sounds.map(({ text }) => text).join("");
    return latin.charAt(0).toUpperCase() + latin.slice(1);
  }

  function transliterate(text) {
    return text.replace(/[\u200b-\u200d\u2060\ufeff]/gu, "").normalize("NFC")
      .replace(/[\u0900-\u0963]+/gu, latinWord)
      .replace(/[०-९]/gu, (digit) => String(digit.charCodeAt(0) - 0x0966))
      .replace(/[।॥॰]/gu, ".");
  }

  function placeOption(hi, code) {
    return { code, hi: cleanLabel(hi), en: cleanLabel(transliterate(hi)) || "Option " + code };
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
    cleanLabel, normalText, bilingual, transliterate, placeOption, matchStored, searchOptions, obviousOption, decodeEntities,
    conditions, appliesTo, codePath
  };
})();
