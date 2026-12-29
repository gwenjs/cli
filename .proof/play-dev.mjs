// THROW-AWAY: `npm run dev`, the address that it prints, and the level played with the keys.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { once } from "node:events";
import { chromium } from "@playwright/test";

// Its own process group: npm starts a shell, and the shell starts the server.
const start = performance.now();
const server = spawn("npm", ["run", "dev"], { detached: true, env: { ...process.env, NO_COLOR: "1", BROWSER: "none" } });
let browser;
try {
  let printed = "";
  const url = await new Promise((resolve, reject) => {
    const read = (chunk) => {
      printed += chunk;
      const found = /http:\/\/localhost:\d+\//.exec(printed);
      if (found) resolve(found[0]);
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    server.once("close", () => reject(new Error(`gwen dev stopped: ${printed}`)));
  });
  browser = await chromium.launch();
  const page = await browser.newPage();
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (answer) => answer.status() >= 400 && failures.push(`${answer.status()} ${answer.url()}`));
  await page.goto(url);
  const keys = page.locator('[data-gwen-hud="keys"]');
  await keys.waitFor();
  fs.writeFileSync(process.env.PROOF_TIME, String(performance.now() - start));
  console.log(`${url} says: ${await keys.textContent()}`);
  const score = page.locator('[data-gwen-hud="score"]');
  console.log(`before: ${await score.textContent()}`);
  await page.keyboard.down("ArrowRight");
  await page.locator('[data-gwen-hud="score"]', { hasText: "SCORE 1" }).waitFor();
  console.log(`after ArrowRight: ${await score.textContent()}`);
  if (process.env.PROOF_PICTURE) await page.screenshot({ path: process.env.PROOF_PICTURE });
  if (failures.length > 0) throw new Error(failures.join("\n"));
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const closed = once(server, "close");
    process.kill(-server.pid);
    await closed;
  }
}
