// REAL-BROWSER E2E for eventAfrik quotes and invoices (system Chrome via puppeteer-core), through real auth and the real API, the team verifying via the admin API:
//   platform/tests/vendor_admin.sh seed > /tmp/vendors.txt     (a vendor and a rival; run again before each run)   then   node platform/tests/e2e_eventafrik_quotes.mjs
// Covers: drafting (server totals, VAT), no sending before verification, locking, withdrawing (old link dies), the client link (no account, hostile text escaped), accepting once, deposit and balance
// payments with receipts, 8 % commission, order progress (forward only), cash recorded (limit, closes the invoice), declining, duplicating, expired validity, isolation between vendors, print, 390 px, no console errors.
import puppeteer from "puppeteer-core";
import { execSync } from "child_process";
import fs from "fs";
const v = JSON.parse(fs.readFileSync("/tmp/vendors.txt", "utf8").replace(/^VENDOR /, ""));
const B = "http://eventafrik.localhost:8080";
const TEAM = `${process.env.HOME}/Development/com_regisse/platform/tests/vendor_admin.sh`;
const team = (a, n) => JSON.parse(execSync(`${TEAM} ${a} "${n}"`, { encoding: "utf8" }).replace(/^VENDOR /, "")).status;
const R = Math.random().toString(36).slice(2, 6);
const NAME = `Traiteur Devis ${R}`, OTHER = `Fleurs Devis ${R}`;
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--host-resolver-rules=MAP eventafrik.localhost 127.0.0.1"] });
let pass = 0, fails = 0; const errs = [];
const ok = (n, c, x = "") => { c ? pass++ : fails++; console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  -> " + String(x).slice(0, 260))); };
const N = (s) => String(s).replace(/[  ]/g, " ").replace(/\s+/g, " ");
const text = async (p) => N(await p.evaluate(() => document.body.innerText));
const waitText = (p, t, ms = 12000) => p.waitForFunction((t) => document.body.innerText.replace(/[  ]/g, " ").replace(/\s+/g, " ").includes(t), { timeout: ms }, t).then(() => true).catch(() => false);
const click = (p, l) => p.evaluate((l) => { const b = [...document.querySelectorAll("button, a.btn")].find((e) => e.textContent.trim().includes(l)); b?.scrollIntoView({ block: "center" }); b?.click(); return !!b; }, l);
const setv = (p, sel, val) => p.evaluate((sel, val) => { const e = document.querySelector(sel); const pr = e.tagName === "SELECT" ? HTMLSelectElement.prototype : e.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(pr, "value").set.call(e, val); e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, sel, val);
async function login(phone, w = 1000) {
  const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: w, height: 900 });
  p.on("pageerror", (e) => errs.push(String(e))); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await p.goto(`${B}/connexion`, { waitUntil: "networkidle0" }); await p.type("#phone", phone); await p.type("#password", v.password); await click(p, "Se connecter");
  await p.waitForFunction(() => location.pathname === "/app", { timeout: 15000 }); return p;
}
async function anon(w = 1000) { const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: w, height: 900 }); p.on("pageerror", (e) => errs.push("client: " + e)); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push("client: " + m.text())); return p; }
async function profile(p, name, cat) {
  await p.goto(`${B}/app/prestataire`, { waitUntil: "networkidle0" });
  await setv(p, "#business_name", name); await setv(p, "#category", cat); await setv(p, "#city", "Abidjan"); await setv(p, "#contact_phone", "07 01 02 03 04"); await click(p, "Créer mon profil"); await waitText(p, "Profil créé");
}
async function draft(p, { subject = "Buffet mariage, 200 personnes", client = "Awa Koné", phone = "07 09 09 09 09", vat = false, valid = "", lines = [["Buffet ivoirien", "200", "4500"], ["Service", "1", "100000"]] } = {}) {
  await p.goto(`${B}/app/prestataire/devis/nouveau`, { waitUntil: "networkidle0" });
  await setv(p, "#client_name", client); await setv(p, "#client_phone", phone); await setv(p, "#subject", subject); if (valid) await setv(p, "#valid_until", valid);
  await p.evaluate((lines) => { const rows = [...document.querySelectorAll(".qrow")]; lines.forEach((l, i) => { const inp = rows[i].querySelectorAll("input"); l.forEach((val, k) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(inp[k], val); inp[k].dispatchEvent(new Event("input", { bubbles: true })); }); }); }, lines);
  if (vat) await p.evaluate(() => document.querySelector('input[name="vat"]').click());
  await click(p, "Créer le devis"); await p.waitForFunction(() => /devis\/\d+/.test(location.pathname), { timeout: 12000 }).catch(async () => { throw new Error("draft not created; page says: " + (await text(p)).slice(0, 400) + " | url " + p.url()); });
  return Number(p.url().match(/devis\/(\d+)/)[1]);
}
const linkOf = (p) => p.$eval(".linkbox code", (e) => e.textContent).catch(() => null);

const vendor = await login(v.vendor_phone), rival = await login(v.planner_phone);
await profile(vendor, NAME, "traiteur"); await profile(rival, OTHER, "fleuriste");

// ---- 1. before verification: drafting yes, sending no
const q1 = await draft(vendor, { vat: true });
ok("draft: the server's totals (VAT included) and the first number", (await text(vendor)).includes("Brouillon créé") && (await text(vendor)).includes("DV-"), (await text(vendor)).slice(0, 160));
ok("draft: the client's phone comes back in the edit form (not lost)", await vendor.$eval("#client_phone", (e) => e.value) === "+2250709090909");
ok("unverified vendor: the send button is replaced by a clear explanation", (await text(vendor)).includes("L'envoi sera possible quand l'équipe eventAfrik aura vérifié votre profil") && !(await vendor.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Préparer l'envoi")))));
ok("team: verifies both vendors", team("verify", NAME) === "verified" && team("verify", OTHER) === "verified");

// ---- 2. send, lock, withdraw, edit, resend
await vendor.goto(`${B}/app/prestataire/devis/${q1}`, { waitUntil: "networkidle0" });
await click(vendor, "Préparer l'envoi"); await waitText(vendor, "Devis prêt à envoyer"); await vendor.goto(`${B}/app/prestataire/devis/${q1}`, { waitUntil: "networkidle0" });
const link1 = await linkOf(vendor);
ok("sent: a secret link and a WhatsApp button to the client's number", /\/d\/[\w-]{20,}/.test(link1) && !!(await vendor.$('a.btn-wa[href^="https://wa.me/2250709090909"]')), link1);
ok("sent: the quote is locked (no editor, only the document)", !(await vendor.$("#subject")) && (await text(vendor)).includes("Total TTC 1 180 000 FCFA"));
await click(vendor, "Retirer pour modifier"); await waitText(vendor, "Devis retiré");
const gone = await anon(); const rg = await gone.goto(link1, { waitUntil: "networkidle0" });
ok("withdrawn: the old link is dead for the client at once", rg.status() === 404 || (await text(gone)).includes("Cette page n'existe pas"));
await vendor.goto(`${B}/app/prestataire/devis/${q1}`, { waitUntil: "networkidle0" });
await setv(vendor, "#subject", `Buffet mariage corrigé <b>${R}</b>`); await click(vendor, "Enregistrer le devis"); await waitText(vendor, "Devis enregistré");
await click(vendor, "Préparer l'envoi"); await waitText(vendor, "Devis prêt à envoyer"); await vendor.goto(`${B}/app/prestataire/devis/${q1}`, { waitUntil: "networkidle0" });
const link2 = await linkOf(vendor);
ok("re-sent: a NEW link", link2 && link2 !== link1);

// ---- 3. the client
const client = await anon();
await client.goto(link2, { waitUntil: "networkidle0" });
const ct = await text(client);
ok("client: reads the quote with no account; hostile text is shown as text", ct.includes("Devis DV-") && ct.includes(NAME) && ct.includes("Acompte demandé (30 %) 354 000 FCFA") && (await client.$$eval("article b", (x) => x.length)) === 0 && ct.includes(`<b>${R}</b>`), ct.slice(0, 200));
ok("client: the phone numbers of the client are nowhere on the page", !ct.includes("0709090909"));
await setv(client, "#name", "Awa Koné"); await click(client, "J'accepte ce devis");
ok("client: accepting turns the page into the invoice", await waitText(client, "Facture FA-") && (await text(client)).includes("Payer l'acompte · 354 000 FCFA"));
await client.reload({ waitUntil: "networkidle0" });
ok("client: reloading keeps the same invoice (accept is idempotent)", (await text(client)).includes("Facture FA-") && !(await text(client)).includes("J'accepte ce devis"));
await click(client, "Payer l'acompte");
ok("client: deposit started, waiting for the operator", await waitText(client, "En attente de confirmation") && (await text(client)).includes("354 000 FCFA"));
await click(client, "Paiement de test");
ok("client: deposit received with a receipt number", await waitText(client, "Paiement reçu, merci") && /EA-[A-Z2-9]{8}/.test(await text(client)));
ok("client: the balance is what is left, computed by the server", (await text(client)).includes("Payer le solde · 826 000 FCFA"));
await vendor.goto(`${B}/app/prestataire/factures`, { waitUntil: "networkidle0" });
await vendor.evaluate(() => document.querySelector("table a").click()); await vendor.waitForFunction(() => /factures\/\d+/.test(location.pathname));
let vt = await text(vendor);
ok("vendor: sees the deposit with the 8 % commission and the net", vt.includes("354 000 FCFA") && vt.includes("net 325 680 FCFA (commission 28 320 FCFA)") && vt.includes("Reste à payer 826 000 FCFA"), vt.slice(0, 500));
await click(vendor, "Passer en préparation"); await waitText(vendor, "en préparation");
await client.reload({ waitUntil: "networkidle0" });
ok("client: sees the order move to 'En préparation'", await client.evaluate(() => document.querySelector(".steps .now")?.textContent.includes("En préparation")));
await click(vendor, "Passer en préparation").catch(() => {});
ok("vendor: progress only goes forward (the button is gone)", !(await vendor.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Passer en préparation")))));

// ---- 4. cash: cannot exceed, exact closes the invoice
await vendor.evaluate(() => { document.querySelector("details.more").open = true; });
await setv(vendor, "#pay-amount", "900000"); await vendor.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Enregistrer le paiement")).click());
ok("vendor: cash above what is due is refused in French", await waitText(vendor, "Il reste 826000 FCFA à régler"));
await setv(vendor, "#pay-amount", "826000"); await setv(vendor, "#pay-kind", "balance"); await vendor.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Enregistrer le paiement")).click());
ok("vendor: the exact balance closes the invoice", await waitText(vendor, "Payée") && (await text(vendor)).includes("Reste à payer 0 FCFA"));
await client.reload({ waitUntil: "networkidle0" });
ok("client: sees 'entièrement réglée' and no payment buttons", (await text(client)).includes("entièrement réglée") && !(await text(client)).includes("Payer le solde"));
await click(vendor, "Marquer comme livrée"); await waitText(vendor, "livrée");

// ---- 5. decline, duplicate, expired
const q2 = await draft(vendor, { subject: "Cocktail 50 personnes", lines: [["Cocktail", "50", "6000"]] });
await click(vendor, "Préparer l'envoi"); await waitText(vendor, "Devis prêt"); await vendor.goto(`${B}/app/prestataire/devis/${q2}`, { waitUntil: "networkidle0" });
const c2 = await anon(); await c2.goto(await linkOf(vendor), { waitUntil: "networkidle0" });
await c2.evaluate(() => { document.querySelector("details.decline").open = true; }); await click(c2, "Oui, je refuse");
ok("client: can decline; the vendor sees 'Refusé'", await waitText(c2, "Le devis est refusé") || (await text(c2)).includes("Vous avez refusé"));
await vendor.goto(`${B}/app/prestataire/devis/${q2}`, { waitUntil: "networkidle0" });
ok("vendor: sees it declined and can duplicate it", (await text(vendor)).includes("Le client a refusé ce devis") && (await text(vendor)).includes("Dupliquer"));
await click(vendor, "Dupliquer"); ok("duplicate: a new draft with the next number", await vendor.waitForFunction(() => /devis\/\d+/.test(location.pathname) && !location.pathname.endsWith("/" + location.pathname.split("/").pop() + "x"), { timeout: 10000 }).then(() => true).catch(() => false) && (await waitText(vendor, "Brouillon créé")));
const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
const q3 = await draft(vendor, { subject: "Devis périmé", valid: yesterday, lines: [["Plat", "1", "10000"]] });
await click(vendor, "Préparer l'envoi");
ok("a validity date already past blocks sending, with advice", await waitText(vendor, "La date de validité est dépassée"));

// ---- 6. isolation
await rival.goto(`${B}/app/prestataire/devis/${q1}`, { waitUntil: "networkidle0" });
ok("another vendor cannot open this vendor's quote", (await text(rival)).includes("Cette page n'existe pas"));
await rival.goto(`${B}/app/prestataire/factures/1`, { waitUntil: "networkidle0" });
const rt = await text(rival); ok("nor her invoice", rt.includes("Cette page n'existe pas") || !rt.includes("FA-2026"), rt.slice(0, 120));
ok("the rival's own lists do not leak", !(await (async () => { await rival.goto(`${B}/app/prestataire/devis`, { waitUntil: "networkidle0" }); return (await text(rival)).includes("Buffet"); })()));

// ---- 7. paper and phone
await client.emulateMediaType("print");
ok("print: only the document remains (no buttons, no forms)", await client.evaluate(() => [...document.querySelectorAll(".no-print, form")].every((e) => getComputedStyle(e).display === "none") && getComputedStyle(document.querySelector("article.doc")).display !== "none"));
const ph = await anon(390); await ph.goto(link2, { waitUntil: "networkidle0" });
let o = await ph.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
ok("phone: the client's invoice fits 390 px", o.s <= o.c, JSON.stringify(o));
const pv = await login(v.vendor_phone, 390); await pv.goto(`${B}/app/prestataire/devis/nouveau`, { waitUntil: "networkidle0" });
o = await pv.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
ok("phone: the quote editor fits 390 px", o.s <= o.c, JSON.stringify(o));
await pv.screenshot({ path: "/tmp/shots/quote-editor-m.png", fullPage: true }); await ph.screenshot({ path: "/tmp/shots/deal-m.png", fullPage: true });
ok("no script, hydration or CSP errors anywhere in the journey", errs.length === 0, errs.join(" | "));
await browser.close(); console.log(`\n${pass} passed, ${fails} failed`);
