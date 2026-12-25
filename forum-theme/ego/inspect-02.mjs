const fs = await import("node:fs/promises");
const path = await import("node:path");
const { fileURLToPath } = await import("node:url");

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "live/actual-20261225");
const task = await useTaskSpace("werden-forum-live-design");
const page = task.page("p1");

await page.goto("https://community.werdenai.com/tags");
console.log("TAGS TITLE:", await page.title());
console.log("TAGS SHOT:", await page.screenshot({ path: out + "/actual-tags-desktop.png" }));
const tagsHtml = await page.evaluate(() => document.documentElement.outerHTML);
await fs.writeFile(out + "/actual-tags.html", tagsHtml, "utf8");
console.log("TAGS HTML bytes:", tagsHtml.length);

await page.goto("https://community.werdenai.com/");
console.log("HOME AGAIN:", await page.title());
const shot = await page.screenshot({ path: out + "/actual-home-desktop-2.png" });
console.log("HOME SHOT:", shot);

try {
  await page.click('loc=role:button[name="发起讨论"]');
  const after = await page.snapshot();
  console.log("AFTER CLICK:");
  console.log(after);
  const compShot = await page.screenshot({ path: out + "/actual-composer-desktop.png" });
  console.log("COMPOSER SHOT:", compShot);
  const compHtml = await page.evaluate(() => document.documentElement.outerHTML);
  await fs.writeFile(out + "/actual-composer.html", compHtml, "utf8");
  console.log("COMPOSER HTML bytes:", compHtml.length);
  await page.press("Escape");
} catch (e) {
  console.log("COMPOSER ERROR:", String(e));
}
