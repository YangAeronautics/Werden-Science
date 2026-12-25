const fs = await import("node:fs/promises");
const path = await import("node:path");
const { fileURLToPath } = await import("node:url");

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "live/actual-20261225");
await fs.mkdir(out, { recursive: true });

const task = await createTaskSpace("werden-forum-live-design");
const page = task.page("p1");
await page.goto("https://community.werdenai.com/");
console.log("TITLE:", await page.title());
console.log("URL:", page.url());
const shot = await page.screenshot({ path: out + "/actual-home-desktop.png" });
console.log("SHOT:", shot);
const html = await page.evaluate(() => document.documentElement.outerHTML);
await fs.writeFile(out + "/actual-home.html", html, "utf8");
console.log("HTML bytes:", html.length);
console.log(await page.snapshot({ scope: "full_page" }));
