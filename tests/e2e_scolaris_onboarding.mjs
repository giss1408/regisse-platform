// REAL-BROWSER JOURNEY: the Scolaris team opens a school and sends its director's code from the app; the director activates and signs in.
// Run through `JOURNEY=onboarding bash e2e_scolaris_web.sh` (it creates the throwaway team account).
import crypto from "crypto";
import { check, fill, launch, newLog, open, screenText, scroll, shot, sleep, summary, tap, waitText, watch } from "./flutter_web.mjs";

const HOST = "scolaris.localhost";
const B = `http://${HOST}:${process.env.HTTP_PORT || 8080}`;
const { DIRECTOR_PHONE, PASSWORD, SHOTS, TEAM_PHONE, TEAM_SECRET, TEAM_STEP } = process.env;
const log = newLog();
const browser = await launch(HOST);

// The authenticator code (RFC 6238). A code is accepted once, so wait for a step newer than the one already used.
async function totp(secret, usedStep) {
  while (Math.floor(Date.now() / 30000) <= usedStep) await sleep(1000);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = crypto.createHmac("sha1", key).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, "0");
}

async function newPage(context) {
  const page = await context.newPage();
  await page.setViewport({ width: 400, height: 860 });
  // WhatsApp is another company's site: record the link the app opens instead of following it
  await page.evaluateOnNewDocument(() => {
    window.__opened = [];
    window.open = (u) => (window.__opened.push(String(u)), null);
  });
  await watch(page, HOST, log);
  return page;
}

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    check(name + " (stopped)", false, e.message);
  }
}

const SCHOOL = `Ecole Accueil ${DIRECTOR_PHONE.slice(-4)}`;
let code = null;
let director = null;
const team = await newPage(await browser.createBrowserContext());

await step("team sign-in", async () => {
  await open(team, B + "/");
  await tap(team, "Équipe Scolaris");
  await fill(team, "Numéro de téléphone", TEAM_PHONE);
  await fill(team, "Mot de passe", PASSWORD);
  await fill(team, "Code d'authentification", await totp(TEAM_SECRET, Number(TEAM_STEP)));
  await tap(team, "Se connecter");
  check("the team signs in and sees the schools", await waitText(team, "Nouvelle école"), await screenText(team));
});

await step("new school", async () => {
  await tap(team, "Nouvelle école");
  await fill(team, "Nom de l'école", SCHOOL);
  await fill(team, "Nom du directeur ou de la directrice", "Awa Accueil");
  await fill(team, "Téléphone du directeur ou de la directrice", DIRECTOR_PHONE);
  await shot(team, SHOTS, "01-new-school");
  await scroll(team, 900);
  await tap(team, "Créer l'école", { last: true });
  check("the school is created from the website", await waitText(team, "École créée"), await screenText(team));
});

await step("codes to send", async () => {
  await tap(team, "Codes à envoyer", { last: true });
  check("the director waits in the queue", await waitText(team, "Awa Accueil"), await screenText(team));
  await shot(team, SHOTS, "02-codes");
  await tap(team, "Préparer le message", { first: true }); // newest first: the button highest on screen is hers
  check("the message is prepared", await waitText(team, "Message prêt"), await screenText(team));
  await tap(team, "Ouvrir WhatsApp");
  await sleep(1000);
  const links = await team.evaluate(() => window.__opened);
  const link = links.find((u) => u.startsWith("https://wa.me/"));
  check("the tap opens a wa.me link to the director's number", !!link && link.includes(DIRECTOR_PHONE.slice(-8)), `${links.length} link(s) opened`);
  code = link && /\*(\d{6})\*/.exec(new URL(link).searchParams.get("text") || "")?.[1];
  check("the link carries a 6-digit code", !!code);
  check("the request is then marked as sent", await waitText(team, "Déjà envoyé"), await screenText(team));
});

await step("director activates", async () => {
  const page = await newPage(await browser.createBrowserContext());
  await open(page, B + "/");
  await tap(page, "J'ai reçu un code d'activation");
  await fill(page, "Numéro de téléphone", DIRECTOR_PHONE);
  await fill(page, "Code reçu (6 chiffres)", code);
  await fill(page, "Nouveau mot de passe", PASSWORD);
  await tap(page, "Activer", { last: true });
  check("the director activates and sees the new school", (await waitText(page, "Premiers pas", 30000)) && (await screenText(page)).includes(SCHOOL), await screenText(page));
  await shot(page, SHOTS, "03-director");
  director = page;
});

await step("first steps", async () => {
  check("a new director is told what to do first", (await waitText(director, "Premiers pas")) && (await screenText(director)).includes("0 sur 4"), await screenText(director));
  await tap(director, "Créer vos classes", { last: true }); // the list names the step too: the button is the lowest
  await tap(director, "Ajouter une classe");
  await tap(director, "CM2");
  await fill(director, "Nom de la classe", "CM2 A");
  await tap(director, "Enregistrer", { last: true });
  check("the class is created from the card", await waitText(director, "CM2 A"), await screenText(director));
  await director.goBack();
  check("the card moves on to the fees", (await waitText(director, "1 sur 4")) && (await screenText(director)).includes("À faire maintenant"), await screenText(director));
  await shot(director, SHOTS, "04-first-steps");
});

await step("help", async () => {
  await tap(director, "Aide");
  check("the help lists what the director may want to do", await waitText(director, "Que voulez-vous faire ?"), await screenText(director));
  await tap(director, "Fixer les frais de scolarité");
  await shot(director, SHOTS, "05-help");
  await tap(director, "M'y emmener");
  check("the button opens the fees screen", await waitText(director, "Choisissez un niveau"), await screenText(director));
});

check("no script or security-policy error, nothing asked of another site", !log.errors.length && !log.foreign.length, [...log.errors, ...log.foreign].join(" | "));
await browser.close();
process.exit(summary("scolaris onboarding"));
