// Renders src/icons/icon.svg to the PNG sizes Chrome needs: npm run icons
// The letter is drawn with an installed Hindi font, so check the result after running.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const folder = new URL("../src/icons/", import.meta.url);
const svg = await readFile(new URL("icon.svg", folder), "utf8");
const browser = await chromium.launch({ channel: "chromium" });
try {
  for (const size of [16, 32, 48, 128]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent("<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>" + svg);
    await page.screenshot({ path: fileURLToPath(new URL("icon-" + size + ".png", folder)), omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
