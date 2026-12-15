import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const html = read("index.html");
const manifest = JSON.parse(read("manifest.webmanifest"));
assert.equal(manifest.id, "/flow-demo/flo-next/");
assert.equal(manifest.scope, "/flow-demo/flo-next/");
assert.equal(manifest.start_url, "/flow-demo/flo-next/?home=2");
assert.equal(manifest.name, "Cora");
assert.equal(manifest.short_name, "Cora");
assert.match(html, /<title>Cora · Studio<\/title>/);
assert.match(html, /name="apple-mobile-web-app-title" content="Cora"/);
assert.match(html, /class="cora-wordmark">Cora<\/span>/);
assert.match(html, /placeholder="Message Cora"/);
assert.match(html, /data-flo-tab="ask"[^>]*>Ask Cora/);
assert.match(html, /Sign in to your original Flo account/);
assert.match(read("freddy.html"), /Freddy · Cora studio requests/);
assert.match(read("full.html"), /href="\.\/\?home=2">Open Cora/);
assert.match(read("backend/channel-aware-controller.mjs"), /You are Cora \(formerly Flo\)/);
for (const [, code] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new Script(code);
const icons = [{ src: "./brand/cora-180.png", sizes: "180x180" }, ...manifest.icons];
assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\.\/brand\/cora-180\.png"/);
for (const icon of icons) {
  const png = readFileSync(new URL("../" + icon.src, import.meta.url));
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16) + "x" + png.readUInt32BE(20), icon.sizes);
}
console.log("Verified Cora display labels, icon dimensions, JS parsing and unchanged installed-app identity.");
