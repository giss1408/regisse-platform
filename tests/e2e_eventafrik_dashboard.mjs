// REAL-BROWSER JOURNEY for the eventAfrik organizer dashboard (system Chrome via puppeteer-core): sign-in gate, session cookies, event creation, programme,
// publish, guests + WhatsApp links + RSVP, Excel export, cagnotte, withdrawal with step-up, committee, hommage identity, 404 on foreign events, parallel session renewal, logout.
// Needs the stack up with SANDBOX_UI=1. Seed first: platform/tests/seed_eventafrik.sh > /tmp/seed2.txt (prints SEED {json} incl. org_phone, org_password).
// Run from a directory that has puppeteer-core in node_modules. Screenshots go to /tmp/shots (create it).
import puppeteer from "puppeteer-core";
import fs from "fs";
const seed = JSON.parse(fs.readFileSync("/tmp/seed2.txt", "utf8").replace(/^SEED /, ""));
const B = "http://eventafrik.localhost:8080";
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--host-resolver-rules=MAP eventafrik.localhost 127.0.0.1"] });
let pass = 0, fails = 0;
const ok = (n, c, x = "") => { c ? pass++ : fails++; console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : "  -> " + String(x).slice(0, 260))); };
const N = (s) => String(s).replace(/[  ]/g, " ");
const text = async (p) => N(await p.evaluate(() => document.body.innerText));
const settle = (p, ms = 400) => new Promise((r) => setTimeout(r, ms));
const clickBtn = (p, label, scope = "body") => p.evaluate((label, scope) => { const b = [...document.querySelector(scope).querySelectorAll("button, a.btn")].find((e) => e.textContent.trim().includes(label)); b?.click(); return !!b; }, label, scope);
const waitText = (p, t, ms = 12000) => p.waitForFunction((t) => document.body.innerText.replace(/[  ]/g, " ").includes(t), { timeout: ms }, t).then(() => true).catch(() => false);
const waitUrl = (p, frag, ms = 12000) => p.waitForFunction((f) => location.pathname.includes(f), { timeout: ms }, frag).then(() => true).catch(() => false);
const setVal = async (p, sel, v) => { await p.click(sel, { clickCount: 3 }).catch(() => {}); await p.$eval(sel, (e) => (e.value = "")); await p.type(sel, v); };

const p = await browser.newPage();
await p.setViewport({ width: 1100, height: 900 });
const errs = []; p.on("pageerror", (e) => errs.push(String(e))); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));

// 1. gate, wrong password, login
await p.goto(`${B}/app`, { waitUntil: "networkidle0" });
ok("unauthenticated /app goes to the sign-in page", p.url().includes("/connexion"), p.url());
await p.type("#phone", seed.org_phone); await p.type("#password", "mauvais-mot-de-passe");
await clickBtn(p, "Se connecter");
ok("wrong password: one neutral message", await waitText(p, "Numéro ou mot de passe incorrect."));
await setVal(p, "#password", seed.org_password);
await clickBtn(p, "Se connecter");
ok("login lands on the dashboard", await waitUrl(p, "/app") && await waitText(p, "Mes événements"), p.url());
const cookies = await p.cookies();
const at = cookies.find((c) => c.name === "ea_at"), rt = cookies.find((c) => c.name === "ea_rt");
ok("tokens are httpOnly cookies scoped to /app, invisible to scripts", !!at?.httpOnly && !!rt?.httpOnly && at.path === "/app" && !(await p.evaluate(() => document.cookie)).includes("ea_"), JSON.stringify({ at: at && [at.httpOnly, at.path], rt: rt && [rt.httpOnly, rt.path] }));
ok("a first-time organizer is asked for her name", await waitText(p, "Indiquez-le maintenant"));
await p.goto(`${B}/app/profil`, { waitUntil: "networkidle0" });
await p.type("#name", "Awa Koné"); await clickBtn(p, "Enregistrer");
ok("profile name saved", await waitText(p, "Votre nom est enregistré."));

// 2. create a wedding
await p.goto(`${B}/app/evenements/nouveau`, { waitUntil: "networkidle0" });
ok("the event form waits for a type before asking anything else", !(await p.$("#title")));
await p.evaluate(() => document.querySelector('input[name="kind"][value="wedding"]').click());
await p.waitForSelector("#title");
await p.type("#title", "Mariage de Awa et Yao"); await p.type("#host_names", "Awa & Yao"); await p.type("#city", "Abidjan"); await p.type("#goal", "2000000");
await p.$eval("#starts_on", (e) => { e.value = "2027-07-11"; e.dispatchEvent(new Event("input", { bubbles: true })); });
await clickBtn(p, "Créer l'événement");
ok("created: lands on the programme with a welcome", await waitUrl(p, "/programme") && await waitText(p, "Événement créé."), p.url());
const evId = p.url().match(/evenements\/(\d+)/)[1];
const base = `${B}/app/evenements/${evId}`;

// 3. programme
await p.type("#new-label", "Mariage civil"); await p.$eval("#new-start", (e) => (e.value = "2027-07-11T09:30")); await p.type("#new-venue", "Mairie de Cocody"); await p.type("#new-pin", "5.3599, -4.0083");
await clickBtn(p, "Ajouter au programme");
ok("ceremony added with its pin, shown in the event's time", await waitText(p, "09h30") && (await text(p)).includes("Mairie de Cocody") && (await text(p)).includes("position enregistrée"));
await p.type("#new-label", "Mauvaise"); await p.$eval("#new-start", (e) => (e.value = "2027-07-11T11:00")); await p.type("#new-pin", "ceci n'est pas une position");
await clickBtn(p, "Ajouter au programme");
ok("a bad pin is refused with advice", await waitText(p, "Collez les coordonnées de Google Maps"));

// 4. publish
await p.goto(base, { waitUntil: "networkidle0" });
ok("overview shows the pre-publish checklist", (await text(p)).includes("Avant de publier") && (await text(p)).includes("Ajouter vos invités"));
await clickBtn(p, "Publier la page");
ok("published: public link shown", await waitText(p, "La page est en ligne"));
const pub = await p.$eval(".linkbox code", (e) => e.textContent);
const slug = pub.split("/e/")[1];
const pg = await browser.newPage(); const r = await pg.goto(`${B}/e/${slug}`, { waitUntil: "networkidle0" });
ok("the public page is live for guests", r.status() === 200 && (await text(pg)).includes("Mariage de Awa et Yao") && (await text(pg)).includes("Mairie de Cocody"));
await pg.close();

// 5. guests
await p.goto(`${base}/invites`, { waitUntil: "networkidle0" });
ok("empty guest list invites the first paste", (await text(p)).includes("Votre liste est vide"));
await p.type("#lines", "Tante Mariam Traoré; 07 01 01 01 01; Famille; 3\nCousin Koffi; 05 05 05 05 05; Amis\nOncle sans numéro\nX; 07 01 02 03 04");
await clickBtn(p, "Ajouter à la liste");
ok("3 guests added, the unreadable line reported", await waitText(p, "3 invités ajoutés.") && (await text(p)).includes("Ligne 4"), (await text(p)).slice(0, 200));
await p.reload({ waitUntil: "networkidle0" });
const wa = await p.$$eval("a.btn-wa", (as) => as.map((a) => a.href));
ok("each guest with a number gets a ready WhatsApp link", wa.length === 2 && wa.every((h) => h.startsWith("https://wa.me/225") && h.includes("text=")), JSON.stringify(wa));
const inviteLink = await p.evaluate(() => { const b = document.querySelector("a.btn-wa"); return decodeURIComponent(b.href.split("text=")[1]).match(/https?:\/\/\S+/)[0]; });
const g = await browser.newPage(); await g.setViewport({ width: 390, height: 800 });
await g.goto(`${B}/i/${inviteLink.split("/i/")[1]}`, { waitUntil: "networkidle0" });
await g.evaluate(() => document.querySelector('input[name="answer"][value="yes"]').click());
await g.evaluate(() => [...document.querySelectorAll("#repondre button")].find((b) => b.className.includes("btn")).click());
ok("a guest answers from her link", await g.waitForFunction(() => document.body.innerText.includes("Merci, votre réponse"), { timeout: 12000 }).then(() => true).catch(() => false));
await g.close();
await p.reload({ waitUntil: "networkidle0" });
const t5 = await text(p);
ok("the organizer sees the answer and that the link was opened", t5.includes("Vient") && t5.includes("Ouverte"), t5.slice(0, 300));
await p.goto(`${base}/invites?rsvp=yes`, { waitUntil: "networkidle0" });
ok("filter by answer", (await text(p)).includes("Cousin Koffi") && !(await text(p)).includes("Tante Mariam Traoré"));
const csv = await p.evaluate(async (u) => { const r = await fetch(u, { credentials: "same-origin" }); return { s: r.status, t: (await r.text()).slice(0, 30), ct: r.headers.get("content-type") }; }, `${base}/invites.csv`);
ok("Excel export works from the signed-in session", csv.s === 200 && csv.t.includes("Nom;Groupe") && csv.ct.startsWith("text/csv"), JSON.stringify(csv));

// 6. money: a donor pays, organizer sees it, withdraws with step-up
const d = await browser.newPage(); await d.goto(`${B}/e/${slug}`, { waitUntil: "networkidle0" });
await d.type("#amount", "40000"); await d.type("#name", "Tonton Jean");
await d.evaluate(() => [...document.querySelectorAll("#don button")].find((b) => b.className.includes("btn")).click());
await d.waitForFunction(() => location.pathname.startsWith("/r/"), { timeout: 15000 });
await d.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Paiement de test")).click());
await d.waitForFunction(() => document.body.innerText.includes("Reçu n°"), { timeout: 15000 }).catch(() => {}); await d.close();
await p.goto(`${base}/cagnotte`, { waitUntil: "networkidle0" });
const t6 = await text(p);
ok("the cagnotte shows the gift, commission and what is available", t6.includes("40 000 FCFA") && t6.includes("1 000 FCFA") && t6.includes("39 000 FCFA") && t6.includes("Tonton Jean"), t6.slice(0, 400));
await clickBtn(p, "Demander un retrait", "body"); await p.evaluate(() => document.querySelector("details.more > summary").click());
await p.waitForSelector("#wd-amount", { visible: true });
await p.type("#wd-amount", "20000"); await p.select("#wd-provider", "wave"); await p.type("#wd-wallet", "07 09 09 09 09"); await p.type("#wd-password", "pas-le-bon");
await p.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Envoyer la demande")).click());
ok("withdrawal with a wrong password is refused", await waitText(p, "Mot de passe incorrect."));
await setVal(p, "#wd-password", seed.org_password);
await p.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Envoyer la demande")).click());
ok("withdrawal with the right password is recorded and masked", await waitText(p, "Demande enregistrée.") || await waitText(p, "Signé, en attente de paiement"), (await text(p)).slice(0, 200));
await p.reload({ waitUntil: "networkidle0" });
const t6b = await text(p);
ok("the wallet is shown masked; balance reduced", t6b.includes("Signé, en attente de paiement") && !t6b.includes("0709090909") && t6b.includes("19 000 FCFA"), t6b.slice(0, 500));

// 7. committee
await p.goto(`${base}/comite`, { waitUntil: "networkidle0" });
await p.type("#m-name", "Chef Koné"); await p.type("#m-phone", "07 02 00 00 01"); await p.select("#m-role", "lead");
await p.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Ajouter au comité")).click());
ok("committee member added; WhatsApp message offered", await waitText(p, "est au comité") && !!(await p.$('a.btn-wa[href^="https://wa.me/"]')));

// 8. hommage event keeps its own identity
await p.goto(`${B}/app/evenements/nouveau`, { waitUntil: "networkidle0" });
await p.evaluate(() => document.querySelector('input[name="kind"][value="funeral"]').click());
await p.waitForSelector("#death_date");
ok("funeral form: no goal field, hommage wording", !(await p.$("#goal")) && (await text(p)).includes("Nom de la personne défunte") && (await text(p)).includes("Aucune commission"));
await p.type("#title", "Hommage à Papa Koné"); await p.type("#host_names", "Papa Koné"); await p.type("#city", "Abidjan");
await clickBtn(p, "Créer l'événement"); await waitUrl(p, "/programme");
ok("hommage workspace: olive edge, 'Dons' tab, no festive words", !!(await p.$(".evhead-hommage")) && (await text(p)).includes("Dons") && !(await text(p)).includes("Cagnotte"));

// 9. security
await p.goto(`${B}/app/evenements/1`, { waitUntil: "networkidle0" });
ok("another organizer's event is a 404, not a hint", (await text(p)).includes("Cette page n'existe pas"), (await text(p)).slice(0, 100));
// session renewal: delete the access cookie, then six parallel requests must share ONE refresh (a second use would end the session)
await p.goto(`${B}/app`, { waitUntil: "networkidle0" });
await p.deleteCookie({ name: "ea_at", url: B, path: "/app" });
const burst = await p.evaluate(async (u) => (await Promise.all(Array.from({ length: 6 }, () => fetch(u, { credentials: "same-origin", redirect: "manual" }).then((r) => r.status)))), `${B}/app`);
await p.goto(`${B}/app`, { waitUntil: "networkidle0" });
ok("expired access token: parallel requests renew the login once and the session survives", burst.every((s) => s === 200) && (await text(p)).includes("Mes événements"), JSON.stringify(burst) + p.url());
ok("no script or CSP errors during the whole journey", errs.length === 0, errs.join(" | "));
await p.screenshot({ path: "/tmp/shots/dash-home.png", fullPage: true });
await p.goto(`${base}/invites`, { waitUntil: "networkidle0" }); await p.screenshot({ path: "/tmp/shots/dash-guests.png", fullPage: true });
await p.goto(`${base}/cagnotte`, { waitUntil: "networkidle0" }); await p.screenshot({ path: "/tmp/shots/dash-cagnotte.png", fullPage: true });
const m = await browser.newPage(); await m.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await m.setCookie(...(await p.cookies()));
for (const [n, u] of [["m-guests", `${base}/invites`], ["m-overview", base]]) { await m.goto(u, { waitUntil: "networkidle0" }); const o = await m.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })); ok(`${n} @390 no horizontal overflow`, o.s <= o.c, JSON.stringify(o)); await m.screenshot({ path: `/tmp/shots/${n}.png`, fullPage: true }); }
// logout
await p.goto(`${B}/app`, { waitUntil: "networkidle0" });
await clickBtn(p, "Se déconnecter");
await settle(p, 2500);
const afterOut = p.url();
await p.goto(`${B}/app`, { waitUntil: "networkidle0" });
ok("logout returns to sign-in, cookies cleared, the dashboard is closed again", afterOut.includes("/connexion") && p.url().endsWith("/connexion") && !(await p.cookies()).some((c) => c.name.startsWith("ea_")), afterOut + " -> " + p.url());
await browser.close();
console.log(`\n${pass} passed, ${fails} failed`);
