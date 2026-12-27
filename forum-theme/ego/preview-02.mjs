const { pathToFileURL, fileURLToPath } = await import("node:url");
const fs = await import("node:fs/promises");
const path = await import("node:path");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = root + "/live/preview-check-20261225";
await fs.mkdir(out, { recursive: true });
const task = await useTaskSpace("werden-forum-preview");
const page = task.page("p1");

for (const [pageName, file] of [
  ["index", "index.html"],
  ["tags", "tags.html"],
  ["composer", "composer.html"],
]) {
  await page.goto(pathToFileURL(root + "/preview/" + file).href);
  await page.waitForLoadState();
  console.log(pageName, "TITLE:", await page.title());
  console.log(pageName, "SHOT:", await page.screenshot({ path: out + "/" + pageName + "-themed.png" }));
}
