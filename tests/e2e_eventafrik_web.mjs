// REAL-BROWSER JOURNEYS for the eventAfrik web app (system Chrome driven by puppeteer-core). Needs the stack up with SANDBOX_UI=1, and the ids from the seed:
//   platform/tests/seed_eventafrik.sh   -> prints SEED {json}; write "<wedding_invite> <wedding_slug> <funeral_invite> <funeral_slug>" to /tmp/ids.txt
//   (cd /some/scratch && npm i puppeteer-core) && node platform/tests/e2e_eventafrik_web.mjs     (run from a directory that has puppeteer-core in node_modules)
// The API rate-limits contributions to 10 per address per hour: repeated runs from one machine will hit it, as designed.
import puppeteer from "puppeteer-core";
import fs from "fs";
const [WI, WS, FI, FS] = fs.readFileSync("/tmp/ids.txt", "utf8").trim().split(/\s+/);
const B = "http://eventafrik.localhost:8080";
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--host-resolver-rules=MAP eventafrik.localhost 127.0.0.1"] });
const out = [];
const ok = (n, c, x = "") => console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  -> " + String(x).slice(0, 200)));
const txt = (p) => p.evaluate(() => document.body.innerText);
async function page() { const p = await browser.newPage(); await p.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true }); p._e = []; p.on("pageerror", (e) => p._e.push(String(e))); p.on("console", (m) => m.type() === "error" && p._e.push(m.text())); return p; }
const clickText = (p, sel, t) => p.evaluate((sel, t) => { const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(t)); el?.click(); return !!el; }, sel, t);

// ---- wedding invitation: RSVP
let p = await page();
await p.goto(`${B}/i/${WI}`, { waitUntil: "networkidle0" });
await p.click('input[name="answer"][value="yes"]');
await p.select("#party", "2");
await p.type("#note", "Nous serons là avec ma sœur.");
await Promise.all([p.waitForFunction(() => document.body.innerText.includes("Merci, votre réponse est enregistrée"), { timeout: 10000 }).catch(() => null), p.click("#repondre form button.btn")]);
ok("wedding: RSVP yes for 2 is confirmed on screen", (await txt(p)).includes("Merci, votre réponse est enregistrée"), (await txt(p)).slice(0, 100));
await p.reload({ waitUntil: "networkidle0" });
ok("wedding: reopening shows her current answer", (await txt(p)).includes("Votre réponse actuelle : Oui, 2 personnes"));
ok("wedding: no script errors", p._e.length === 0, p._e.join("|"));
await p.close();

// ---- party above the invitation is refused with the API's French message
p = await page();
await p.goto(`${B}/i/${WI}`, { waitUntil: "networkidle0" });
await p.evaluate(() => { const s = document.querySelector("#party"); const o = document.createElement("option"); o.value = "9"; o.text = "9"; s.add(o); });
await p.select("#party", "9"); await p.click('input[name="answer"][value="yes"]');
await p.click("#repondre form button.btn");
await p.waitForSelector(".notice-error", { timeout: 10000 }).catch(() => null);
ok("wedding: more people than invited is refused in French", await p.evaluate(() => document.querySelector(".notice-error")?.textContent.includes("personne(s) au plus")), (await txt(p)).split("\n").filter((l) => l.includes("valable")).join("|"));
await p.close();

// ---- funeral: donation -> receipt, anonymous by default, tone-correct words
p = await page();
await p.goto(`${B}/e/${FS}`, { waitUntil: "networkidle0" });
ok("funeral: anonymous box is ticked by default", await p.$eval('input[name="anonymous"]', (e) => e.checked));
ok("funeral: no empty livre d'or heading", !(await txt(p)).includes("Livre d'or"));
ok("funeral: submit disabled until an amount", await p.$eval("form button", (b) => b.disabled).catch(() => false) === true);
await clickText(p, "label.chip", "10\u00a0000");
ok("funeral: button shows the amount", (await p.$eval("#don form button.btn", (b) => b.textContent)).includes("Rendre hommage · 10 000 FCFA"));
await p.type("#message", "Toutes nos condoléances à la famille.");
await p.click("#don form button.btn"); await p.waitForFunction(() => location.pathname.startsWith("/r/"), { timeout: 15000 }).catch(() => null);
ok("funeral: lands on the receipt page waiting for the operator", p.url().includes("/r/") && (await txt(p)).includes("En attente de confirmation"), p.url() + (await txt(p)).slice(0, 80));
await Promise.all([p.waitForFunction(() => document.body.innerText.includes("Votre hommage a été enregistré"), { timeout: 15000 }).catch(() => null), clickText(p, "button", "Paiement de test")]);
const t = await txt(p);
ok("funeral: receipt in the hommage tone with number and amount", t.includes("Votre hommage a été enregistré") && /EA-[A-Z2-9]{8}/.test(t) && t.includes("10 000 FCFA") && !t.includes("Merci pour votre contribution"), t.slice(0, 160));
ok("funeral: anonymous receipt does not name a donor", !t.includes("Donateur"));
await p.emulateMediaType("print");
ok("print: the button and footer are hidden on paper", await p.evaluate(() => getComputedStyle(document.querySelector(".no-print") || document.body).display === "none" || !document.querySelector(".no-print")));
ok("funeral: no script errors", p._e.length === 0, p._e.join("|"));
await p.close();

// ---- wedding donation with a name and amount shown
p = await page();
await p.goto(`${B}/e/${WS}`, { waitUntil: "networkidle0" });
await p.type("#amount", "15 000"); await p.type("#name", "Cousine Fanta");
await p.click('input[name="show_amount"]');
await p.click("#don form button.btn"); await p.waitForFunction(() => location.pathname.startsWith("/r/"), { timeout: 15000 }).catch(() => null);
await Promise.all([p.waitForFunction(() => document.body.innerText.includes("Merci pour votre contribution"), { timeout: 15000 }).catch(() => null), clickText(p, "button", "Paiement de test")]);
const w = await txt(p);
ok("wedding: joyful thanks, named donor on the receipt", w.includes("Merci pour votre contribution !") && w.includes("Cousine Fanta") && w.includes("15 000 FCFA"), w.slice(0, 160));
await p.goto(`${B}/e/${WS}`, { waitUntil: "networkidle0" });
const wall = await txt(p);
ok("wedding: the public wall now lists her with her amount and the new total", wall.includes("Cousine Fanta") && /\d+ contributions/.test(wall) && /Cousine Fanta\s+15\s000/.test(wall.replace(/\u00a0/g, " ")), JSON.stringify(wall.slice(wall.indexOf("Ils ont"), wall.indexOf("Ils ont") + 300)));
await p.close();

// ---- offline worker registers on an event page
p = await page();
await p.goto(`${B}/e/${WS}`, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 1500));
ok("offline: service worker registered for the programme", await p.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())));
await p.close();
await browser.close();

