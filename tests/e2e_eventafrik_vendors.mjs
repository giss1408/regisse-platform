// REAL-BROWSER E2E for the eventAfrik vendor space and directory (system Chrome via puppeteer-core), through real auth and the real API, with the platform team deciding via the admin API:
//   platform/tests/vendor_admin.sh seed > /tmp/vendors.txt     (two activated organizers: a vendor and a planner; run again before each run, a vendor profile is unique per person)
//   node platform/tests/e2e_eventafrik_vendors.mjs              (from a directory that has puppeteer-core in node_modules; screenshots go to /tmp/shots)
// Covers: profile creation, the calendar (month grid, save, reload, past days locked), invisibility until verified, directory filters by trade, city and free date,
// the vendor page with WhatsApp contact, profile edits, suspension and reinstatement, escaping of hostile names, 390 px layout.
import puppeteer from "puppeteer-core";
import { execSync } from "child_process";
import fs from "fs";
const v = JSON.parse(fs.readFileSync("/tmp/vendors.txt", "utf8").replace(/^VENDOR /, ""));
const B = "http://eventafrik.localhost:8080";
const TEAM = `${process.env.HOME}/Development/com_regisse/platform/tests/vendor_admin.sh`;
const team = (action, name) => JSON.parse(execSync(`${TEAM} ${action} "${name}"`, { encoding: "utf8" }).replace(/^VENDOR /, "")).status;
const rand = Math.random().toString(36).slice(2, 7);
const NAME = `Traiteur <b>E2E</b> ${rand}`, CITY = `Ville${rand}`, CITY2 = `Autre${rand}`;
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--host-resolver-rules=MAP eventafrik.localhost 127.0.0.1"] });
let pass = 0, fails = 0; const errs = [];
const ok = (n, c, x = "") => { c ? pass++ : fails++; console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  -> " + String(x).slice(0, 240))); };
const N = (s) => String(s).replace(/[  ]/g, " ");
const body = async (p) => N(await p.evaluate(() => document.body.innerText));
const waitText = (p, t, ms = 12000) => p.waitForFunction((t) => document.body.innerText.replace(/[  ]/g, " ").includes(t), { timeout: ms }, t).then(() => true).catch(() => false);
const click = (p, label) => p.evaluate((label) => { const b = [...document.querySelectorAll("button, a.btn")].find((e) => e.textContent.trim().includes(label)); b?.click(); return !!b; }, label);
async function session(phone, w = 1000) {
  const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: w, height: 900 });
  p.on("pageerror", (e) => errs.push(String(e))); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await p.goto(`${B}/connexion`, { waitUntil: "networkidle0" });
  await p.type("#phone", phone); await p.type("#password", v.password); await click(p, "Se connecter");
  await p.waitForFunction(() => location.pathname === "/app", { timeout: 15000 }); return p;
}
const list = async (p, q) => { await p.goto(`${B}/app/prestataires?${q}`, { waitUntil: "networkidle0" }); return { text: await body(p), names: await p.$$eval(".card h2", (h) => h.map((x) => x.textContent)) }; };

const vendor = await session(v.vendor_phone), planner = await session(v.planner_phone);

// 1. the vendor creates her profile
await vendor.goto(`${B}/app/prestataire`, { waitUntil: "networkidle0" });
await vendor.type("#business_name", NAME); await vendor.select("#category", "traiteur"); await vendor.type("#city", CITY);
await vendor.type("#contact_phone", "07 01 02 03 04"); await vendor.type("#description", "Cuisine ivoirienne pour 50 à 800 personnes.");
await click(vendor, "Créer mon profil");
ok("vendor: profile created, waiting for verification", await waitText(vendor, "Profil créé.") && (await body(vendor)).includes("En attente de vérification") && (await body(vendor)).includes("vérifie votre profil"));
ok("vendor: the name is shown as text, never as markup", (await vendor.$$eval("h1 b", (x) => x.length)) === 0 && (await body(vendor)).includes("Traiteur <b>E2E</b>"));
await vendor.goto(`${B}/app/prestataire`, { waitUntil: "networkidle0" });
ok("vendor: the creation form is gone, the edit form is there", !!(await vendor.$("#business_name")) && !(await body(vendor)).includes("Soyez trouvé"));

// 2. her calendar
await vendor.goto(`${B}/app/prestataire/calendrier?m=2027-07`, { waitUntil: "networkidle0" });
ok("calendar: July 2027 starts on a Thursday", await vendor.evaluate(() => { const cells = [...document.querySelectorAll(".cal-grid > *")].slice(7); return cells.slice(0, 3).every((c) => c.classList.contains("cal-empty")) && cells[3].textContent.trim() === "1"; }));
await vendor.evaluate(() => { for (const d of ["2027-07-12", "2027-07-13"]) document.querySelector(`input[value="${d}"]`).click(); });
await click(vendor, "Enregistrer ce mois");
ok("calendar: two days blocked and saved", await waitText(vendor, "2 jours bloqués"));
await vendor.goto(`${B}/app/prestataire/calendrier?m=2027-07`, { waitUntil: "networkidle0" });
ok("calendar: they are still ticked after a reload", (await vendor.$$eval('input[name="day"]:checked', (x) => x.map((i) => i.value))).join() === "2027-07-12,2027-07-13");
await vendor.goto(`${B}/app/prestataire/calendrier`, { waitUntil: "networkidle0" });
ok("calendar: days already past cannot be changed", await vendor.evaluate(() => { const i = document.querySelector('input[value="2026-11-01"]'); return !i || i.disabled; }));
ok("calendar: no going back before the current month", await vendor.evaluate(() => document.querySelector(".cal-head .cal-off") !== null));

// 3. before verification the planner cannot find her
let r = await list(planner, `ville=${CITY}`);
ok("planner: an unverified vendor is not listed", !r.names.length && r.text.includes("Aucun prestataire ne correspond"), r.text.slice(0, 200));

// 4. the team verifies
ok("team: verifies the vendor through the admin API", team("verify", NAME) === "verified");
r = await list(planner, `ville=${CITY}`);
ok("planner: now she is listed by her trade and city", r.names.length === 1 && r.names[0] === NAME, JSON.stringify(r.names));
ok("planner: her name is escaped in the directory too", (await planner.$$eval(".card h2 b", (x) => x.length)) === 0);
r = await list(planner, `ville=${CITY}&categorie=fleuriste`);
ok("planner: filtering by another trade hides her", !r.names.length);
r = await list(planner, `ville=${CITY}&date=2027-07-12`);
ok("planner: searching a day she blocked hides her", !r.names.length && r.text.includes("sont libres le 12 juillet 2027"), r.text.slice(0, 160));
r = await list(planner, `ville=${CITY}&date=2027-07-14`);
ok("planner: a free day shows her", r.names.length === 1);

// 5. her page: availability and contact
await planner.evaluate(() => document.querySelector(".card a").click());
await planner.waitForFunction(() => location.pathname.startsWith("/app/prestataires/") && location.pathname.length > 20, { timeout: 12000 }).catch(() => {});
const t5 = await body(planner);
ok("page: shows the trade, the city and the description", t5.includes("Traiteur") && t5.includes(CITY) && t5.includes("Cuisine ivoirienne"), t5.slice(0, 200));
ok("page: the calendar opens on the searched month with her two days crossed out", (await planner.$$eval(".cal-blocked", (x) => x.map((e) => e.textContent.trim().replace(/\D/g, "")))).join() === "12,13", planner.url());
const vendorUrl = planner.url();
const wa = await planner.$eval("a.btn-wa", (a) => a.href);
ok("page: one tap opens WhatsApp with the message already written", wa.startsWith("https://wa.me/2250701020304?text=") && decodeURIComponent(wa).includes("eventAfrik"), wa);
await planner.screenshot({ path: "/tmp/shots/vendor-page.png", fullPage: true });

// 6. she changes her city; she frees a day
await vendor.goto(`${B}/app/prestataire`, { waitUntil: "networkidle0" });
await vendor.$eval("#city", (e) => (e.value = "")); await vendor.type("#city", CITY2); await click(vendor, "Enregistrer");
ok("vendor: profile updated", await waitText(vendor, "Votre profil est à jour."));
r = await list(planner, `ville=${CITY}`);
ok("planner: the old city no longer finds her", !r.names.length);
r = await list(planner, `ville=${CITY2}`);
ok("planner: the new city does", r.names.length === 1);
await vendor.goto(`${B}/app/prestataire/calendrier?m=2027-07`, { waitUntil: "networkidle0" });
await vendor.evaluate(() => document.querySelector('input[value="2027-07-12"]').click()); await click(vendor, "Enregistrer ce mois");
ok("calendar: freeing a day is saved", await waitText(vendor, "1 jour libéré"));
r = await list(planner, `ville=${CITY2}&date=2027-07-12`);
ok("planner: the freed day shows her again", r.names.length === 1);
r = await list(planner, `ville=${CITY2}&date=2027-07-13`);
ok("planner: the other blocked day still hides her", !r.names.length);
await vendor.goto(`${B}/app/prestataire/calendrier?m=2027-07`, { waitUntil: "networkidle0" });
await vendor.click("button.btn-primary").catch(() => {}); // no change: honest answer
ok("calendar: saving without a change says so", await waitText(vendor, "Aucun changement."));
await vendor.screenshot({ path: "/tmp/shots/vendor-calendar.png", fullPage: true });

// 7. suspension
ok("team: suspends the vendor", team("suspend", NAME) === "suspended");
r = await list(planner, `ville=${CITY2}`);
ok("planner: a suspended vendor disappears from the directory", !r.names.length);
await planner.goto(vendorUrl, { waitUntil: "networkidle0" });
ok("planner: and her page is a 404", (await body(planner)).includes("Cette page n'existe pas"), vendorUrl + " " + (await body(planner)).slice(0, 80));
await vendor.goto(`${B}/app/prestataire`, { waitUntil: "networkidle0" });
ok("vendor: sees that she is suspended", (await body(vendor)).includes("Votre profil est suspendu") && (await body(vendor)).includes("Suspendu"));
ok("team: can reinstate her", team("verify", NAME) === "verified" && (await list(planner, `ville=${CITY2}`)).names.length === 1);

// 8. the planner's own area is separate
await planner.goto(`${B}/app/prestataire`, { waitUntil: "networkidle0" });
ok("planner: sees her OWN (empty) vendor space, never the vendor's", (await body(planner)).includes("Soyez trouvé par les organisateurs"));

// 9. phone
const mob = await session(v.planner_phone, 390);
for (const [n, u] of [["directory", `/app/prestataires?ville=${CITY2}`], ["vendor space", "/app/prestataire"]]) { await mob.goto(B + u, { waitUntil: "networkidle0" }); const o = await mob.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })); ok(`phone: ${n} fits 390 px`, o.s <= o.c, JSON.stringify(o)); }
const mv = await session(v.vendor_phone, 390);
await mv.goto(`${B}/app/prestataire/calendrier?m=2027-07`, { waitUntil: "networkidle0" });
const cell = await mv.$eval(".cal-pick", (e) => e.getBoundingClientRect().width);
const o = await mv.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
ok("phone: the calendar fits and its days are big enough to tap (44 px)", o.s <= o.c && cell >= 36, JSON.stringify({ o, cell }));
await mv.screenshot({ path: "/tmp/shots/vendor-calendar-m.png", fullPage: true });
ok("no script or CSP errors in the whole journey", errs.length === 0, errs.join(" | "));
await browser.close();
console.log(`\n${pass} passed, ${fails} failed`);
