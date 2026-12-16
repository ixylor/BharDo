function getDirectory(directory, name) {
  return new Promise((resolve, reject) => directory.getDirectory(name, {}, resolve, reject));
}

function getFile(directory, name) {
  return new Promise((resolve, reject) => directory.getFile(name, {}, resolve, reject));
}

async function dataDirectory(kind) {
  const root = await new Promise((resolve) => chrome.runtime.getPackageDirectoryEntry(resolve));
  return getDirectory(await getDirectory(root, "data"), kind);
}

async function entries(kind) {
  let directory;
  try {
    directory = await dataDirectory(kind);
  } catch (error) {
    if (error.name === "NotFoundError") return [];
    throw error;
  }
  const reader = directory.createReader();
  const files = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    files.push(...batch.filter((entry) => entry.isFile && entry.name.endsWith(".json")));
  }
}

async function read(entry) {
  const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
  const record = JSON.parse(await file.text());
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Invalid record");
  return record;
}

export async function listRecords() {
  let kind = "customer";
  let files = await entries(kind);
  if (!files.length) {
    kind = "samples";
    files = await entries(kind);
  }
  return Promise.all(files.map(async (entry) => {
    const id = entry.name.slice(0, -5);
    const sample = kind === "samples";
    try {
      return { id, sample, record: await read(entry) };
    } catch {
      return { id, sample, error: "Could not read this JSON file." };
    }
  }));
}

export async function getRecord(id) {
  if (typeof id !== "string" || !id || /[\\/]/.test(id)) throw new Error("Invalid record id");
  const customers = await entries("customer");
  const kind = customers.length ? "customer" : "samples";
  return read(await getFile(await dataDirectory(kind), id + ".json"));
}
