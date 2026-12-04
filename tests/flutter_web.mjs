// Drives a Flutter web app in the system Chrome (puppeteer-core). Flutter draws on a canvas, so the page has no ordinary buttons: we switch on
// its accessibility tree (the same one screen readers use) and find things there by their visible words, then click where they are.
// puppeteer-core is loaded from the CURRENT directory's node_modules.
import { createRequire } from "module";
const puppeteer = createRequire(process.cwd() + "/package.json")("puppeteer-core");

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
let passed = 0;
export function check(name, cond, extra = "") {
  cond ? passed++ : failed++;
  console.log((cond ? "  PASS  " : "  FAIL  ") + name + (cond ? "" : "  -> " + String(extra).slice(0, 300)));
}
export function summary(title) {
  console.log(`\n${title}: ${passed} passed, ${failed} failed`);
  return failed === 0 ? 0 : 1;
}

// HEADFUL=1 shows the browser window and slows the journey down enough to follow it.
export const headful = process.env.HEADFUL === "1";

// Names other than the site's own do not resolve: a request to another company's server cannot leave the machine (and is reported).
export async function launch(host) {
  return puppeteer.launch({
    executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: !headful,
    slowMo: headful ? 40 : 0,
    args: [`--host-resolver-rules=MAP ${host} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost`, "--lang=fr-FR", ...(headful ? ["--window-size=520,1020", "--no-first-run", "--no-default-browser-check"] : [])],
  });
}

// Records script and security-policy errors, requests to other hosts, and downloaded bytes.
export async function watch(page, host, log) {
  page.on("pageerror", (e) => log.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error" && !/Content Security Policy/i.test(m.text())) return;
    // A refused request (401, 404...) prints this line; the screens' own checks cover those.
    if (/^Failed to load resource: the server responded with a status of/.test(m.text())) return log.httpErrors.push(m.text() + " " + (m.location()?.url || ""));
    // Flutter 3.24 engine, seen with a visible window after a picture is decoded: Chrome frees the frame itself. Nothing is broken.
    if (/^A VideoFrame was garbage collected without being closed/.test(m.text())) return;
    log.errors.push(m.text());
  });
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (/^(https?|wss?):$/.test(u.protocol) && u.hostname !== host) log.foreign.push(r.url());
  });
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  cdp.on("Network.loadingFinished", (e) => (log.bytes += e.encodedDataLength));
}
export const newLog = () => ({ errors: [], foreign: [], httpErrors: [], bytes: 0 });

export async function enable(page, timeout = 90000) {
  await page.waitForSelector("flt-semantics-placeholder", { timeout });
  await page.evaluate(() => document.querySelector("flt-semantics-placeholder").click());
  await page.waitForFunction(() => document.querySelectorAll("flt-semantics").length > 0, { timeout });
}
export async function open(page, url) {
  await page.goto(url, { waitUntil: "load" });
  await enable(page);
  await sleep(1500); // the first screen is still settling: typing now can lose characters
}
export async function reload(page) {
  await page.reload({ waitUntil: "load" });
  await enable(page);
}

// Every labelled element: { text, x, y, area, role, tag }.
const NODES = () =>
  [...document.querySelectorAll("flt-semantics, flt-semantics input, flt-semantics textarea")].map((e) => {
    const own = [...e.childNodes].filter((n) => n.nodeType === 3 || n.nodeName === "SPAN").map((n) => n.textContent).join(" ");
    const text = [e.getAttribute("aria-label"), own].filter(Boolean).join(" ").replace(/[  ]/g, " ");
    const r = e.getBoundingClientRect();
    return { text, x: r.x + r.width / 2, y: r.y + r.height / 2, area: r.width * r.height, role: e.getAttribute("role") || "", tag: e.tagName };
  }).filter((n) => n.text && n.area > 0);

export const screenText = async (page) => (await page.evaluate(NODES)).map((n) => n.text).join("\n");

export async function waitText(page, text, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if ((await screenText(page)).includes(text)) return true;
    await sleep(250);
  }
  return false;
}

// The element whose words include `label`: exact words first ("WhatsApp" is not "Retirer l'accord WhatsApp"), then a button before a plain
// text, then the smallest. `last` picks the lowest on screen instead (a sheet's button), `first` the highest (the first row of a list).
async function find(page, label, { timeout = 15000, input = false, last = false, first = false } = {}) {
  const end = Date.now() + timeout;
  const height = page.viewport().height;
  while (Date.now() < end) {
    let hits = (await page.evaluate(NODES)).filter((n) => n.text.includes(label) && (!input || n.tag === "INPUT" || n.tag === "TEXTAREA"));
    const visible = hits.filter((n) => n.y > 0 && n.y < height);
    if (visible.length) {
      const exact = (n) => n.text.trim() === label;
      visible.sort((a, b) => exact(b) - exact(a) || (first ? a.y - b.y : last ? b.y - a.y : (b.role === "button") - (a.role === "button") || a.area - b.area));
      return visible[0];
    }
    // Not on screen yet (a list builds only what is visible): after a moment, scroll the middle of the page.
    if (hits.length || Date.now() > end - timeout + 2000) {
      await page.mouse.move(page.viewport().width / 2, height / 2);
      await page.mouse.wheel({ deltaY: hits.length && hits[0].y <= 0 ? -250 : 250 });
    }
    await sleep(300);
  }
  throw new Error(`not on screen: "${label}"\n--- screen:\n${(await screenText(page)).slice(0, 800)}`);
}

export async function tap(page, label, options) {
  const n = await find(page, label, options);
  await page.mouse.click(n.x, n.y);
  await sleep(400);
}

// Scrolls the middle of the page: a row behind the bottom bar is "on screen" for the accessibility tree but a click there hits the bar.
export async function scroll(page, dy) {
  await page.mouse.move(page.viewport().width / 2, page.viewport().height / 2);
  await page.mouse.wheel({ deltaY: dy });
  await sleep(800);
}

export async function fill(page, label, value) {
  const n = await find(page, label, { input: true });
  await page.mouse.click(n.x, n.y);
  await sleep(300);
  await page.mouse.click(n.x, n.y, { count: 3 }); // replace what the field already holds
  await sleep(200);
  // Punctuation goes in as text: puppeteer's key for "-" claims to be on the number pad, a combination no keyboard sends and Flutter rejects.
  for (const c of value) {
    if (/[A-Za-z0-9 ]/.test(c)) await page.keyboard.type(c, { delay: 15 });
    else await page.keyboard.sendCharacter(c);
  }
  await sleep(200);
}

export async function shot(page, dir, name) {
  const before = page.viewport();
  await page.setViewport({ width: 360, height: 740 });
  await sleep(700);
  await page.screenshot({ path: `${dir}/${name}.png` });
  await page.setViewport(before);
  await sleep(500);
}
