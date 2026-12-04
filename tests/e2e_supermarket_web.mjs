// REAL-BROWSER JOURNEY for the supermarket in the browser. Run through e2e_supermarket_web.sh (it seeds the shop and the customer).
import http from "http";
import { check, enable, fill, headful, launch, newLog, open, reload, screenText, shot, sleep, summary, tap, waitText, watch } from "./flutter_web.mjs";

const HOST = "supermarket.localhost";
const PORT = process.env.HTTP_PORT || 8080;
const B = `http://${HOST}:${PORT}`;
const { CUSTOMER_PHONE, PRODUCT_MARK, PASSWORD, SHOTS, NO_SHARED_WORKER } = process.env;
const PRODUCT = `Pâte à tartiner ${PRODUCT_MARK}`;
const LIST = `Courses ${PRODUCT_MARK}-${Date.now() % 10000}`; // its own name, so REUSE=1 runs again
const ITEM = "Savon noir";
const log = newLog();
const failedRequests = [];
const images = [];
let token = ""; // the page's own sign-in, read off its requests, to ask the server what it received
const browser = await launch(HOST);
const VIEW = { width: 400, height: 860 };

async function newPage(context) {
  const page = await context.newPage();
  if (NO_SHARED_WORKER) await page.evaluateOnNewDocument(() => delete window.SharedWorker);
  await page.setViewport(VIEW);
  await watch(page, HOST, log);
  page.on("request", (r) => {
    const a = r.headers().authorization;
    if (a) token = a;
  });
  page.on("requestfailed", (r) => failedRequests.push(`${r.failure()?.errorText} ${r.url()}`));
  page.on("response", (r) => {
    if (r.url().includes("/media/")) images.push({ url: r.url(), status: r.status() });
  });
  return page;
}

const api = (path) =>
  new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: PORT, path, headers: { host: HOST, authorization: token } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(body) });
        } catch (e) {
          reject(new Error(`${path} -> ${res.statusCode} ${body.slice(0, 200)}`));
        }
      });
    }).on("error", reject);
  });

async function step(name, fn) {
  try {
    if (headful) {
      console.log(`  ...   ${name}`);
      await sleep(1500);
    }
    await fn();
  } catch (e) {
    check(name + " (stopped)", false, e.message);
  }
}
const gone = async (page, text) => !(await screenText(page)).includes(text);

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

const shopper = await browser.createBrowserContext();
const page = await newPage(shopper);

await step("guest", async () => {
  await open(page, B + "/");
  check("a guest sees the seeded offer", await waitText(page, PRODUCT), await screenText(page));
  await sleep(2000);
  check("its picture is served by the web address itself", images.some((i) => i.status === 200 && i.url.startsWith(B + "/media/")), JSON.stringify(images));
  check("the page is cross-origin isolated", await page.evaluate(() => crossOriginIsolated));
  await shot(page, SHOTS, "01-offers");
  const home = await screenText(page);
  check("the home counts the days left and offers the shortcuts", /Se termine dans \d+ jours/.test(home) && home.includes("Mes listes"), home);
  check("the offer shows its discount and price per kg", home.includes("-25") && /3\s750\sF\sCFA \/ kg/.test(home), home);
  await tap(page, "Semaine prochaine");
  check("next week's flyer is there", await waitText(page, `Semaine suivante ${PRODUCT_MARK}`), await screenText(page));
  await shot(page, SHOTS, "01b-next-week");
  await tap(page, "Cette semaine");
  await waitText(page, `Prospectus Web ${PRODUCT_MARK}`);
  await fill(page, "Rechercher une offre", "zzzz");
  check("a search with no match says so", await waitText(page, "Aucune offre ne correspond"));
  await tap(page, "Effacer la recherche"); // a filled field no longer carries its hint
  await fill(page, "Rechercher une offre", `pate a tartiner ${PRODUCT_MARK}`);
  check("a search without accents finds the accented product", await waitText(page, PRODUCT), await screenText(page));
});

await step("sign-in", async () => {
  await tap(page, "Compte");
  await tap(page, "Se connecter");
  await fill(page, "Numéro de téléphone", CUSTOMER_PHONE);
  await fill(page, "Mot de passe", PASSWORD);
  await tap(page, "Se connecter", { last: true });
  check("the customer signs in", await waitText(page, "Se déconnecter"), await screenText(page));
  await shot(page, SHOTS, "02-account");
  await reload(page);
  check("sign-in survives a reload", await waitText(page, "Se déconnecter"), await screenText(page));
});

await step("offline list", async () => {
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true));
  await tap(page, "Listes");
  check("the lists page is ready", await waitText(page, "Nouvelle liste"), await screenText(page));
  await sleep(3000); // let the app's files settle into the browser's cache
  await page.setOfflineMode(true);
  await tap(page, "Nouvelle liste");
  await fill(page, "Nom de la liste", LIST);
  await tap(page, "Créer");
  if (!(await screenText(page)).includes("Ajouter un article")) await tap(page, LIST);
  await tap(page, "Ajouter un article");
  await fill(page, "Article", ITEM);
  await tap(page, "Ajouter", { last: true });
  check("a list and its item are made offline", await waitText(page, ITEM), await screenText(page));
  await shot(page, SHOTS, "03-offline-list");
  // a second tab opened while offline shares the waiting list; back online, both try to send it at once
  const twin = await shopper.newPage();
  if (NO_SHARED_WORKER) await twin.evaluateOnNewDocument(() => delete window.SharedWorker);
  await twin.setViewport(VIEW);
  await twin.setOfflineMode(true);
  await twin.goto(B + "/#/lists", { waitUntil: "load" });
  await enable(twin);
  check("a second tab opened offline shows the waiting list", await waitText(twin, LIST), await screenText(twin));
  await Promise.all([page.setOfflineMode(false), twin.setOfflineMode(false)]);
  let lists = [];
  for (let i = 0; i < 40; i++) {
    const r = await api("/api/v1/lists");
    lists = r.json.results || [];
    if (lists.some((l) => l.name === LIST && JSON.stringify(l).includes(ITEM))) break;
    await sleep(1000);
  }
  await sleep(3000); // a second, wrong copy would show up now
  lists = (await api("/api/v1/lists")).json.results || [];
  const mine = lists.filter((l) => l.name === LIST);
  const detail = mine.length ? JSON.stringify(mine[0].items ? mine[0] : (await api(`/api/v1/lists/${mine[0].id}`)).json) : "";
  check("back online the server has the list exactly once", mine.length === 1, JSON.stringify(lists));
  check("...with its item exactly once", detail.split(ITEM).length === 2, detail);
  await twin.close();
  await page.bringToFront();
});

await step("offline reload", async () => {
  await reload(page); // online once more: every file now passes through the service worker
  await sleep(3000);
  await page.setOfflineMode(true);
  try {
    await reload(page);
    check("offline, a reload shows the list and keeps the sign-in", await waitText(page, LIST), await screenText(page));
    await shot(page, SHOTS, "04-offline-reload");
  } finally {
    await page.setOfflineMode(false);
  }
});

await step("addresses", async () => {
  await tap(page, "Compte");
  await tap(page, "Ma carte de fidélité");
  check("a page opened on top shows its own address", await waitText(page, "Présentez ce code") && page.url().endsWith("#/card"), page.url());
  await page.goBack();
  await sleep(1500);
  check("the browser's back button closes it", page.url().endsWith("#/account") && (await waitText(page, "Se déconnecter")), page.url());
});

await step("loyalty card", async () => {
  await page.goto(B + "/#/card", { waitUntil: "load" });
  await reload(page);
  check("the card page asks to raise the screen brightness", await waitText(page, "Augmentez la luminosité"), await screenText(page));
  check("...and shows the card number", /Numéro de carte : [\d ,]{13,}/.test(await screenText(page)), await screenText(page));
  await shot(page, SHOTS, "05-card");
  await tap(page, "Accueil");
  check("opened by its address, the card page has a way home", await waitText(page, "Rechercher une offre"), await screenText(page));
});

await step("two tabs", async () => {
  await tap(page, "Listes");
  check("the first tab shows the list", await waitText(page, LIST));
  const second = await newPage(shopper);
  await open(second, B + "/#/lists");
  check("a second tab is signed in and shows the list", await waitText(second, LIST), await screenText(second));
  await second.goto(B + "/#/account");
  await tap(second, "Se déconnecter");
  await sleep(1500);
  if ((await screenText(second)).includes("Annuler")) await tap(second, "Se déconnecter", { last: true });
  check("the second tab signs out", await waitText(second, "Se connecter"), await screenText(second));
  await page.bringToFront();
  await sleep(5000);
  await enable(page);
  check("the first tab becomes a guest", await waitText(page, "Connectez-vous pour créer vos listes"), await screenText(page));
  check("...and no longer shows the list", await gone(page, LIST), await screenText(page));
  await shot(page, SHOTS, "06-signed-out");
});

console.log("  INFO  failed requests: " + [...new Set(failedRequests.filter((f) => !f.includes("ERR_INTERNET_DISCONNECTED")))].join(" | "));
const errors = log.errors.filter((e) => !e.includes("ERR_INTERNET_DISCONNECTED"));
check("no script or security-policy error", errors.length === 0, errors.join(" | "));
check("no request to another company's server", log.foreign.length === 0, log.foreign.join(" "));
if (log.httpErrors.length) console.log("  INFO  refused requests: " + [...new Set(log.httpErrors)].slice(0, 8).join(" | "));
if (headful) await sleep(5000);
await browser.close();
process.exit(summary(`supermarket web journey${NO_SHARED_WORKER ? " (no shared worker)" : ""}`));
