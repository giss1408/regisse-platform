// END-TO-END, in a real browser: the school's own settings. The director chooses the app colour, a weekly day off, a free day (today) and a
// pupil's number; the parent then sees them. Run through: JOURNEY=school bash platform/tests/e2e_scolaris_web.sh
import zlib from "zlib";
import { check, fill, headful, launch, newLog, open, screenText, scroll, shot, sleep, summary, tap, waitText, watch } from "./flutter_web.mjs";

const HOST = "scolaris.localhost";
const B = `http://${HOST}:${process.env.HTTP_PORT || 8080}`;
const { DIRECTOR_PHONE, PARENT_PHONE, PASSWORD, SHOTS } = process.env;
const VIOLET = [0x6d, 0x28, 0xd9];
const NUMBER = `GSP-${Date.now() % 100000}`;
const log = newLog();
const browser = await launch(HOST);

// How many pixels of the visible page are (nearly) this colour: the app is drawn on a canvas, so the picture is what can be checked.
async function pixels(page, [r, g, b]) {
  const png = Buffer.from(await page.screenshot());
  let width = 0, channels = 4, data = [];
  for (let at = 8; at < png.length; ) {
    const size = png.readUInt32BE(at), type = png.toString("ascii", at + 4, at + 8), body = png.subarray(at + 8, at + 8 + size);
    if (type === "IHDR") { width = body.readUInt32BE(0); channels = body[9] === 2 ? 3 : 4; }
    if (type === "IDAT") data.push(body);
    at += size + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(data)), stride = width * channels;
  let previous = Buffer.alloc(stride), found = 0;
  for (let y = 0; y * (stride + 1) < raw.length; y++) {
    const filter = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? line[i - channels] : 0, up = previous[i], corner = i >= channels ? previous[i - channels] : 0;
      const p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner);
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      line[i] = (line[i] + [0, left, up, (left + up) >> 1, paeth][filter]) & 255;
    }
    for (let i = 0; i < stride; i += channels) if (Math.abs(line[i] - r) < 8 && Math.abs(line[i + 1] - g) < 8 && Math.abs(line[i + 2] - b) < 8) found++;
    previous = line;
  }
  return found;
}

async function newPage(context) {
  const page = await context.newPage();
  await page.setViewport({ width: 400, height: 860 });
  await watch(page, HOST, log);
  return page;
}
async function step(name, fn) {
  try {
    if (headful) { console.log(`  ...   ${name}`); await sleep(1500); }
    await fn();
  } catch (e) {
    check(name + " (stopped)", false, e.message);
  }
}
async function signIn(page, phone) {
  await fill(page, "Numéro de téléphone", phone);
  await fill(page, "Mot de passe", PASSWORD);
  await tap(page, "Se connecter");
}

const staff = await browser.createBrowserContext();
const page = await newPage(staff);
await step("director signs in", async () => {
  await open(page, B + "/");
  await signIn(page, DIRECTOR_PHONE);
  check("the director signs in", await waitText(page, "Encaissé aujourd'hui"), await screenText(page));
});

await step("colour", async () => {
  await tap(page, "Profil");
  await tap(page, "Couleur de l'application");
  await tap(page, "Violet");
  check("the director chooses the colour", await waitText(page, "Couleur enregistrée"), await screenText(page));
  await sleep(1500);
  // the profile page only uses the colour for the role badge and the selected tab: a few dozen exact pixels
  check("...and the app takes it at once", (await pixels(page, VIOLET)) > 20, `${await pixels(page, VIOLET)} violet pixels`);
  await shot(page, SHOTS, "11-profile-violet");
  await sleep(4500); // the "saved" message covers the rows below
});

await step("days without class", async () => {
  await scroll(page, 600);
  await tap(page, "Jours sans classe");
  await tap(page, "Samedi");
  await tap(page, "Ajouter des jours libres");
  await fill(page, "Nom (fête, congés)", "Congés E2E");
  await tap(page, "Du");
  await tap(page, "OK"); // today
  await tap(page, "Enregistrer");
  check("the director adds today as a free day", await waitText(page, "Congés E2E"), await screenText(page));
  await shot(page, SHOTS, "12-calendar");
  await tap(page, "Retour");
});

await step("pupil number", async () => {
  await tap(page, "Élèves");
  await tap(page, "Fanta");
  await tap(page, "Modifier les numéros");
  await fill(page, "Numéro de l'élève", NUMBER);
  await tap(page, "Enregistrer");
  check("the school gives the pupil its own number", await waitText(page, `N° ${NUMBER}`), await screenText(page));
});

const family = await browser.createBrowserContext();
await step("parent week", async () => {
  const p = await newPage(family);
  await open(p, B + "/");
  await tap(p, "Je suis parent");
  await signIn(p, PARENT_PHONE);
  check("the parent signs in", await waitText(p, "Fanta"), await screenText(p));
  await sleep(1500);
  check("the parent's app has the school's colour", (await pixels(p, VIOLET)) > 100, `${await pixels(p, VIOLET)} violet pixels`);
  await tap(p, "Fanta");
  check("the child's page has the school's colour", (await sleep(1500), (await pixels(p, VIOLET)) > 1000), `${await pixels(p, VIOLET)} violet pixels`);
  await tap(p, "Emploi du temps");
  await waitText(p, "Lundi");
  const week = await screenText(p);
  check("the parent sees the whole week: Monday to Friday with Monday's course", ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Mathématiques"].every((w) => week.includes(w)), week);
  check("...today shown as the free day, with its name", week.includes("Pas de classe · Congés E2E"), week);
  check("...and the weekly day off is not listed", !week.includes("Samedi"), week);
  await shot(p, SHOTS, "13-parent-week");
  await tap(p, "Retour");
  await tap(p, "Signaler une absence");
  await tap(p, "Signaler une absence", { last: true });
  check("an absence cannot be reported for a day without class", await waitText(p, "Pas de classe le"), await screenText(p));
});

check("no script or security-policy error", log.errors.length === 0, [...new Set(log.errors)].slice(0, 5).join(" | "));
check("no request to another company's server", log.foreign.length === 0, [...new Set(log.foreign)].slice(0, 5).join(" | "));
await browser.close();
process.exit(summary("SCOLARIS SCHOOL SETTINGS"));
