// REAL-BROWSER E2E for the eventAfrik animated cards (system Chrome via puppeteer-core), through real auth and the real API, the team verifying via the admin API:
//   platform/tests/seed_eventafrik.sh > /tmp/seed2.txt   (run again before each run: click counts are asserted)   then   node platform/tests/e2e_eventafrik_cards.mjs
// Covers: templates per tone, hostile template names, picker, photo shrink to WebP, same-origin protection of the photo route (curl: browsers cannot forge Origin), the opening (once per visit, Escape,
// reduced motion), weight budget, click tracking, verified badge rules, the 1080x1920 Status picture, 390 px, no console errors.
import puppeteer from "puppeteer-core";
import { execSync } from "child_process";
import fs from "fs";
const seed = JSON.parse(fs.readFileSync("/tmp/seed2.txt", "utf8").replace(/^SEED /, ""));
const B = "http://eventafrik.localhost:8080";
const TEAM = `${process.env.HOME}/Development/com_regisse/platform/tests/vendor_admin.sh`;
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--host-resolver-rules=MAP eventafrik.localhost 127.0.0.1"] });
let pass = 0, fails = 0; const errs = [];
const ok = (n, c, x = "") => { c ? pass++ : fails++; console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  -> " + String(x).slice(0, 240))); };
const N = (s) => String(s).replace(/[  ]/g, " ").replace(/\s+/g, " ");
const text = async (p) => N(await p.evaluate(() => document.body.innerText));
const waitText = (p, t, ms = 12000) => p.waitForFunction((t) => document.body.innerText.replace(/[  ]/g, " ").replace(/\s+/g, " ").includes(t), { timeout: ms }, t).then(() => true).catch(() => false);
const click = (p, l) => p.evaluate((l) => { const b = [...document.querySelectorAll("button, a.btn")].find((e) => e.textContent.trim().includes(l)); b?.scrollIntoView({ block: "center" }); b?.click(); return !!b; }, l);
async function ctx(w = 1000) { const c = await browser.createBrowserContext(); const p = await c.newPage(); await p.setViewport({ width: w, height: 900 }); p.on("pageerror", (e) => errs.push(String(e))); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push(m.text())); return p; }
const org = await ctx();
await org.goto(`${B}/connexion`, { waitUntil: "networkidle0" }); await org.type("#phone", seed.org_phone); await org.type("#password", seed.org_password); await click(org, "Se connecter");
await org.waitForFunction(() => location.pathname === "/app", { timeout: 15000 });
await org.goto(`${B}/app`, { waitUntil: "networkidle0" });
const ids = await org.$$eval(".card a", (as) => as.map((a) => ({ id: a.href.split("/").pop(), t: a.textContent })));
const W = ids.find((x) => x.t.includes("Mariage")).id, F = ids.find((x) => x.t.includes("Hommage")).id;
const API = (path, init) => org.evaluate(async (p, i) => { const r = await fetch(p, i); return { s: r.status, t: await r.text() }; }, path, init);

// ---- templates by tone
await org.goto(`${B}/app/evenements/${W}/parametres`, { waitUntil: "networkidle0" });
ok("wedding picker offers the 4 joyful templates only", (await org.$$eval('input[name="card_template"]', (x) => x.map((i) => i.value))).join() === "indigo,kente,wax,ivoire");
await org.goto(`${B}/app/evenements/${F}/parametres`, { waitUntil: "networkidle0" });
ok("funeral picker offers the 3 hommage templates only", (await org.$$eval('input[name="card_template"]', (x) => x.map((i) => i.value))).join() === "sobre,bougie,olivier");
await org.goto(`${B}/app/evenements/${F}/apercu?t=kente`, { waitUntil: "networkidle0" });
ok("a wedding template in the URL of a funeral falls back to its own tone", await org.evaluate(() => document.querySelector("[data-card]").dataset.card === "sobre"));
await org.goto(`${B}/app/evenements/${F}/apercu?t=%3Cscript%3E`, { waitUntil: "networkidle0" });
ok("hostile template names are ignored", await org.evaluate(() => document.querySelector("[data-card]").dataset.card === "sobre") && !(await text(org)).includes("<script>"));
for (const tpl of ["kente", "wax", "ivoire", "indigo"]) {
  await org.goto(`${B}/app/evenements/${W}/parametres`, { waitUntil: "networkidle0" });
  await org.evaluate((t) => { document.querySelector(`input[name="card_template"][value="${t}"]`).click(); [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Enregistrer").click(); }, tpl);
  await waitText(org, "Modifications enregistrées");
  const page = await ctx(); await page.goto(`${B}/e/${seed.wedding_slug}`, { waitUntil: "networkidle0" });
  ok(`wedding saved as ${tpl}: the public page wears it`, await page.evaluate((t) => document.querySelector("[data-card]").dataset.card === t, tpl));
  await page.close();
}
// the photo route changes state with the login cookie: it must refuse a request that does not come from the site itself
const cookie = (await org.cookies()).filter((c) => c.name.startsWith("ea_")).map((c) => `${c.name}=${c.value}`).join("; ");
const forged = (origin) => Number(execSync(`curl -s -o /dev/null -w "%{http_code}" -X DELETE -H "Host: eventafrik.localhost:8080" -H "Cookie: ${cookie}" ${origin ? `-H "Origin: ${origin}"` : ""} http://127.0.0.1:8080/app/evenements/${W}/photo`, { encoding: "utf8" }));
ok("the photo route refuses a request from another site (even with the real login cookie)", (await forged("http://evil.example")) === 403);
ok("... and one with no Origin at all", (await forged(null)) === 403);

// ---- photo: a 4000x3000 phone picture becomes a small WebP
await org.goto(`${B}/app/evenements/${W}/parametres`, { waitUntil: "networkidle0" });
const original = await org.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 4000; c.height = 3000; const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 4000, 3000); gr.addColorStop(0, "#f2a900"); gr.addColorStop(1, "#141b4d"); g.fillStyle = gr; g.fillRect(0, 0, 4000, 3000);
  for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${Math.random() * 255 | 0},${Math.random() * 255 | 0},${Math.random() * 255 | 0},.4)`; g.beginPath(); g.arc(Math.random() * 4000, Math.random() * 3000, 10 + Math.random() * 60, 0, 7); g.fill(); }
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.95)); const f = new File([blob], "couple.jpg", { type: "image/jpeg" });
  const dt = new DataTransfer(); dt.items.add(f); const inp = document.getElementById("photo-input"); inp.files = dt.files; inp.dispatchEvent(new Event("change", { bubbles: true })); return blob.size;
});
ok("photo: a multi-megabyte picture is shrunk in the browser and saved", await waitText(org, "Photo enregistrée") && original > 1_000_000, original);
const kb = Number((await text(org)).match(/Photo enregistrée \((\d+) Ko, WebP\)/)?.[1] ?? 9999);
ok("photo: it is a WebP under 300 KB", kb > 0 && kb < 300, kb + " KB");
const pv = await org.evaluate(async (slug) => { const r = await fetch(`/api/photo/${slug}?v=1`); return { s: r.status, ct: r.headers.get("content-type"), cc: r.headers.get("cache-control") }; }, seed.wedding_slug);
ok("photo: served as image/webp with a one-hour cache", pv.s === 200 && pv.ct === "image/webp" && /max-age=3600/.test(pv.cc), JSON.stringify(pv));

// ---- the guest opening
const guest = await ctx();
await guest.goto(`${B}/i/${seed.wedding_invite}`, { waitUntil: "networkidle0" });
ok("guest: the opening covers the page, greets her by name and shows the photo", await guest.evaluate(() => { const i = document.querySelector(".intro"); return !!i && i.textContent.includes("Tante Mariam") && !!i.querySelector("img.portrait"); }));
const w = await guest.evaluate(() => { const nav = performance.getEntriesByType("navigation")[0]; const res = performance.getEntriesByType("resource"); return Math.round(((nav.encodedBodySize || 0) + res.reduce((s, r) => s + (r.encodedBodySize || 0), 0)) / 1024); });
ok(`weight: the whole animated invitation with its photo is ${w} KB (budget 2048, aim under 600)`, w < 600, w);
await guest.evaluate(() => [...document.querySelectorAll(".intro button")].find((b) => b.textContent.includes("Ouvrir")).click());
await guest.waitForFunction(() => !document.querySelector(".intro"), { timeout: 5000 }).catch(() => {});
ok("guest: tapping opens the card and the page is there", !(await guest.$(".intro")) && (await text(guest)).includes("Confirmer ma présence"));
await guest.reload({ waitUntil: "networkidle0" }); await new Promise((r) => setTimeout(r, 600));
ok("guest: seen once per visit (no second opening on a reload)", !(await guest.$(".intro")));
const second = await ctx(); await second.goto(`${B}/i/${seed.wedding_invite}`, { waitUntil: "networkidle0" });
ok("guest: a new visit shows the opening again", !!(await second.$(".intro")));
await second.keyboard.press("Escape"); await second.waitForFunction(() => !document.querySelector(".intro"), { timeout: 5000 }).catch(() => {});
ok("guest: Escape skips the opening (keyboard users)", !(await second.$(".intro")));
// clicks
await guest.evaluate(() => { for (const sel of ['a[href*="google.com/maps"]', 'a[href^="/api/ics/"]', '.hero-actions a[href="#repondre"]']) { const a = document.querySelector(sel); a.addEventListener("click", (e) => e.preventDefault(), { once: true }); a.click(); } });
await new Promise((r) => setTimeout(r, 1500));
await org.goto(`${B}/app/evenements/${W}`, { waitUntil: "networkidle0" });
const tile = (await org.$$eval(".tile", (t) => t.map((x) => x.innerText.replace(/\s+/g, " ")))).find((x) => x.includes("Clics"));
ok("organizer: sees what the guest tapped", !!tile && /Itinéraire 1/.test(tile) && /Réponse 1/.test(tile) && /Calendrier 1/.test(tile), tile);
// reduced motion
const rm = await ctx(); await rm.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
await rm.goto(`${B}/e/${seed.funeral_slug}`, { waitUntil: "networkidle0" });
ok("reduced motion: no animation or transition on the opening", await rm.evaluate(() => { const c = getComputedStyle(document.querySelector(".intro-center")); const i = getComputedStyle(document.querySelector(".intro")); return c.animationName === "none" && (i.transitionDuration === "0s" || i.transitionProperty === "none"); }));

// ---- funeral
await org.goto(`${B}/app/evenements/${F}/parametres`, { waitUntil: "networkidle0" });
await org.evaluate(() => { document.querySelector('input[name="card_template"][value="olivier"]').click(); [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Enregistrer").click(); }); await waitText(org, "Modifications enregistrées");
const fp = await ctx(); await fp.goto(`${B}/e/${seed.funeral_slug}`, { waitUntil: "networkidle0" });
ok("funeral: the olive-branch card, drawn slowly, no festive words", await fp.evaluate(() => !!document.querySelector(".olive") && !/🎉|Je viens|félicitations/i.test(document.body.innerText)));
ok("funeral: not verified, no badge", !(await text(fp)).includes("Page vérifiée"));
const v1 = JSON.parse(execSync(`${TEAM} event-verify ${F}`, { encoding: "utf8" }).replace(/^VENDOR /, ""));
ok("team: refuses to verify a funeral whose lead and treasurer have not signed in", v1.status === 409 && v1.detail === "committee_incomplete", JSON.stringify(v1));
const v2 = JSON.parse(execSync(`${TEAM} event-verify ${W}`, { encoding: "utf8" }).replace(/^VENDOR /, ""));
const wp = await ctx(); await wp.goto(`${B}/e/${seed.wedding_slug}`, { waitUntil: "networkidle0" });
ok("team: verifies the wedding; guests see the badge", v2.verified === true && (await text(wp)).includes("Page vérifiée par eventAfrik"));
await org.goto(`${B}/app/evenements/${W}/parametres`, { waitUntil: "networkidle0" });
await org.$eval("#host_names", (e) => (e.value = "")); await org.type("#host_names", "Awa et Yao (modifié)"); await org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Enregistrer").click()); await waitText(org, "Modifications enregistrées");
await wp.reload({ waitUntil: "networkidle0" });
ok("changing the names removes the badge until the team checks again", !(await text(wp)).includes("Page vérifiée par eventAfrik"));

// ---- the Status picture
for (const [name, id, wh] of [["wedding", W, [1080, 1920]], ["funeral", F, [1080, 1920]]]) {
  const img = await org.evaluate(async (id) => { const r = await fetch(`/app/evenements/${id}/statut.png`); const b = await r.blob(); const bm = await createImageBitmap(b); return { s: r.status, t: r.headers.get("content-type"), d: r.headers.get("content-disposition"), kb: Math.round(b.size / 1024), w: bm.width, h: bm.height }; }, id);
  ok(`status picture (${name}): a 1080x1920 PNG, offered as a download`, img.s === 200 && img.t === "image/png" && img.w === wh[0] && img.h === wh[1] && /attachment/.test(img.d), JSON.stringify(img));
}
const anon = await ctx(); const ar = await anon.goto(`${B}/app/evenements/${W}/statut.png`, { waitUntil: "networkidle0" });
ok("status picture: closed to someone who is not signed in", anon.url().includes("/connexion") || ar.status() === 401, anon.url());

// ---- phone
const ph = await ctx(390); await ph.goto(`${B}/i/${seed.funeral_invite}`, { waitUntil: "networkidle0" });
const o = await ph.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth, btn: (() => { const b = [...document.querySelectorAll(".intro button")][0]; const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && r.height >= 44; })() }));
ok("phone: the opening fits 390 px and its button is reachable and big enough", o.s <= o.c && o.btn, JSON.stringify(o));
await ph.screenshot({ path: "/tmp/shots/intro-funeral-m.png" });
ok("no script, hydration or CSP errors anywhere", errs.length === 0, errs.join(" | "));
await browser.close(); console.log(`\n${pass} passed, ${fails} failed`);
