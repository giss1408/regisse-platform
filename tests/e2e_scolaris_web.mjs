// REAL-BROWSER JOURNEY for Scolaris in the browser. Run through e2e_scolaris_web.sh (it creates the school, the director and the parent).
import fs from "fs";
import { check, enable, fill, headful, launch, newLog, open, reload, screenText, shot, sleep, summary, tap, waitText, watch } from "./flutter_web.mjs";

const HOST = "scolaris.localhost";
const B = `http://${HOST}:${process.env.HTTP_PORT || 8080}`;
const { DIRECTOR_PHONE, PARENT_PHONE, PASSWORD, SHOTS, LOGO } = process.env;
const log = newLog();
const browser = await launch(HOST);
const VIEW = { width: 400, height: 860 };

async function newPage(context) {
  const page = await context.newPage();
  await page.setViewport(VIEW);
  await watch(page, HOST, log);
  return page;
}
async function signIn(page, phone) {
  await fill(page, "Numéro de téléphone", phone);
  await fill(page, "Mot de passe", PASSWORD);
  await tap(page, "Se connecter");
}
const DASHBOARD = "Encaissé aujourd'hui";
const SIGN_IN = "Se connecter";

async function step(name, fn) {
  try {
    if (headful) {
      console.log(`  ...   ${name}`);
      await sleep(1500); // a moment to look at the screen
    }
    await fn();
  } catch (e) {
    check(name + " (stopped)", false, e.message);
  }
}

// First visit, empty cache: every byte the page downloads (the service worker is bypassed, it would hide them).
await step("first visit size", async () => {
  const context = await browser.createBrowserContext();
  const p = await context.newPage();
  const size = newLog();
  const cdp = await p.createCDPSession();
  await cdp.send("Network.enable");
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  cdp.on("Network.loadingFinished", (e) => (size.bytes += e.encodedDataLength));
  await open(p, B + "/");
  await sleep(4000);
  console.log(`  INFO  first visit, empty cache: ${(size.bytes / 1048576).toFixed(2)} MB downloaded`);
  await context.close();
});

const staff = await browser.createBrowserContext();
const page = await newPage(staff);
await step("sign-in", async () => {
  await open(page, B + "/");
  check("the app opens on the sign-in page", await waitText(page, SIGN_IN));
  await shot(page, SHOTS, "01-sign-in");
  await signIn(page, DIRECTOR_PHONE);
  check("the director signs in and sees the dashboard", await waitText(page, DASHBOARD), await screenText(page));
  await shot(page, SHOTS, "02-dashboard");
});

await step("five reloads", async () => {
  let still = 0;
  for (let i = 0; i < 5; i++) {
    await reload(page);
    if (await waitText(page, DASHBOARD)) still++;
  }
  check("five reloads: still signed in each time", still === 5, `${still}/5`);
});

await step("duplicated tab", async () => {
  const opened = new Promise((resolve) => staff.once("targetcreated", resolve));
  await page.evaluate(() => void window.open(location.href));
  const copy = await (await opened).page();
  await copy.setViewport(VIEW);
  await enable(copy);
  check("a duplicated tab asks to sign in", (await waitText(copy, SIGN_IN)) && !(await screenText(copy)).includes(DASHBOARD), await screenText(copy));
  await copy.close();
  await page.bringToFront();
  await reload(page);
  check("...and the original is still signed in", await waitText(page, DASHBOARD), await screenText(page));
});

await step("new tab", async () => {
  const other = await newPage(staff);
  await open(other, B + "/");
  check("a new tab asks to sign in", await waitText(other, SIGN_IN), await screenText(other));
  await other.close();
  await page.bringToFront();
});

await step("student page", async () => {
  await tap(page, "Élèves");
  await tap(page, "Fanta");
  check("the student's page opens", await waitText(page, "Encaisser"), await screenText(page));
  const address = page.url();
  await reload(page);
  check("reload on a student's page: same page", (await waitText(page, "Encaisser")) && page.url() === address && address.includes("#/students/"), page.url() + "\n" + (await screenText(page)));
  await shot(page, SHOTS, "03-student");
  await tap(page, "Retour");
  check("...and the back button leads home", await waitText(page, DASHBOARD), await screenText(page));
});

await step("whatsapp and call", async () => {
  await tap(page, "Élèves");
  await tap(page, "Fanta");
  const before = log.errors.length;
  const opened = new Promise((resolve) => {
    staff.once("targetcreated", resolve);
    setTimeout(() => resolve(null), 8000);
  });
  await tap(page, "WhatsApp");
  const target = await opened;
  check("the WhatsApp button opens a new tab on wa.me", !!target && target.url().startsWith("https://wa.me/225"), target ? target.url() : "no tab");
  if (target) await (await target.page())?.close();
  await page.bringToFront();
  await tap(page, "Appeler");
  await sleep(800);
  check("the call button raises no error", log.errors.length === before, log.errors.slice(before).join("|"));
  // A tel: link opens a tab of its own in a desktop browser: close it, or the app's tab stays in the background and stops drawing.
  for (const other of await staff.pages()) if (other !== page) await other.close();
  await page.bringToFront();
});

await step("payment", async () => {
  await tap(page, "Encaisser");
  await fill(page, "Montant", "1000");
  await tap(page, "Espèces");
  await tap(page, "Encaisser", { last: true });
  check("the app asks to confirm the amount", await waitText(page, "1 000 FCFA · Espèces"), await screenText(page));
  await tap(page, "Encaisser"); // the confirmation's button
  check("a cash payment shows a receipt number", await waitText(page, "REC-"), await screenText(page));
  await shot(page, SHOTS, "04-receipt");
  await tap(page, "Retour");
  await tap(page, "Retour");
});

await step("logo", async () => {
  await tap(page, "Profil");
  await shot(page, SHOTS, "05-profile");
  await tap(page, "Logo de l'école");
  const chooser = page.waitForFileChooser({ timeout: 15000 });
  await tap(page, "Choisir une image");
  await (await chooser).accept([LOGO]);
  check("a PNG logo is uploaded through the file chooser", await waitText(page, "Logo enregistré"), await screenText(page));
});

const parents = await browser.createBrowserContext();
await step("parent", async () => {
  const p = await newPage(parents);
  await open(p, B + "/");
  await tap(p, "Je suis parent");
  await signIn(p, PARENT_PHONE);
  check("a parent signs in and sees the child", await waitText(p, "Fanta"), await screenText(p));
  await shot(p, SHOTS, "06-parent");
});

check("no script or security-policy error", log.errors.length === 0, [...new Set(log.errors)].slice(0, 5).join(" | "));
const foreign = [...new Set(log.foreign)].filter((u) => !u.startsWith("https://wa.me/"));
check("no request to another company's server", foreign.length === 0, foreign.slice(0, 5).join(" | "));
if (log.httpErrors.length) console.log("  INFO  refused requests seen:\n    " + [...new Set(log.httpErrors)].slice(0, 8).join("\n    "));
console.log(`  INFO  screenshots at 360 px: ${SHOTS}  ->  ${fs.readdirSync(SHOTS).join(" ")}`);
await browser.close();
process.exit(summary("SCOLARIS WEB"));
