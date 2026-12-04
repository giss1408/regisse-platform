// REAL-BROWSER E2E for the eventAfrik music, Status video and link-preview photo (system Chrome via puppeteer-core + curl + ffprobe), through real auth and the real API:
//   platform/tests/seed_eventafrik.sh > /tmp/seed2.txt     then     node platform/tests/e2e_eventafrik_music_video.mjs   (needs ffmpeg and ffprobe on the machine)
// Covers: music choices per tone, nothing requested before the tap, play/loop/cut/restart, hommage volume, silence by default, the MP4 (codecs, size, audio or none, cache, login, button),
// the 1200x630 preview with the photo (pixel check) and its fallbacks, no console errors.
import puppeteer from "puppeteer-core";
import { execSync } from "child_process";
import fs from "fs";
const seed = JSON.parse(fs.readFileSync("/tmp/seed2.txt", "utf8").replace(/^SEED /, ""));
const B = "http://eventafrik.localhost:8080";
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--host-resolver-rules=MAP eventafrik.localhost 127.0.0.1", "--autoplay-policy=document-user-activation-required"] });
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
const cookie = async () => (await org.cookies()).filter((c) => c.name.startsWith("ea_")).map((c) => `${c.name}=${c.value}`).join("; ");
const curl = async (path, extra = "") => execSync(`curl -s -m 150 -H "Host: eventafrik.localhost:8080" -H "Cookie: ${await cookie()}" ${extra} http://127.0.0.1:8080${path}`, { encoding: "buffer", maxBuffer: 50_000_000 });
const probe = (file, entries) => execSync(`ffprobe -v error -show_entries ${entries} -of csv=p=0 ${file}`, { encoding: "utf8" }).trim().replace(/\n/g, " ");

// ---- the picker
await org.goto(`${B}/app/evenements/${W}/parametres`, { waitUntil: "networkidle0" });
ok("wedding: music choices are silence, kora, fete", (await org.$$eval("#music option", (o) => o.map((x) => x.value))).join() === ",kora,fete");
await org.goto(`${B}/app/evenements/${F}/parametres`, { waitUntil: "networkidle0" });
ok("funeral: music choices are silence and recueil only", (await org.$$eval("#music option", (o) => o.map((x) => x.value))).join() === ",recueil");
await org.goto(`${B}/app/evenements/${W}/parametres`, { waitUntil: "networkidle0" });
await org.evaluate(() => { const s = document.getElementById("music"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "fete"); s.dispatchEvent(new Event("change", { bubbles: true })); });
ok("a sample player appears for the chosen loop, not loaded until played", await org.evaluate(() => { const a = document.querySelector("audio.sample"); return !!a && a.preload === "none" && a.src.endsWith("/music/fete.mp3"); }));
await org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Enregistrer").click()); await waitText(org, "Modifications enregistrées");

// ---- the guest: silence before the tap, music after, a button to cut it
const g = await ctx();
const asked = []; g.on("request", (r) => /\/music\//.test(r.url()) && asked.push(r.url()));
await g.goto(`${B}/i/${seed.wedding_invite}`, { waitUntil: "networkidle0" });
ok("before the tap: no music file requested, the button offers to start it", asked.length === 0 && (await g.$eval(".music-btn", (b) => b.textContent)).includes("Écouter la musique"));
await g.click(".intro .btn-saffron"); await new Promise((r) => setTimeout(r, 2500));
const st = await g.evaluate(() => { const a = document.querySelector("audio"); return { playing: !a.paused, vol: Math.round(a.volume * 100) / 100, loop: a.loop, src: a.getAttribute("src"), pressed: document.querySelector(".music-btn").getAttribute("aria-pressed") }; });
ok("after the tap: the chosen loop plays, looped, at the joyful volume", st.playing && st.loop && st.src === "/music/fete.mp3" && st.vol > 0.4 && st.pressed === "true" && asked.length === 1, JSON.stringify(st));
await g.click(".music-btn"); await new Promise((r) => setTimeout(r, 400));
ok("the guest can cut it", await g.evaluate(() => document.querySelector("audio").paused && document.querySelector(".music-btn").getAttribute("aria-pressed") === "false"));
await g.click(".music-btn"); await new Promise((r) => setTimeout(r, 800));
ok("... and start it again", await g.evaluate(() => !document.querySelector("audio").paused));
const mute = await ctx(); await mute.goto(`${B}/e/${seed.funeral_slug}`, { waitUntil: "networkidle0" });
ok("an event without music has no player at all (silence is the default)", !(await mute.$("audio")) && !(await mute.$(".music-btn")));

// ---- the hommage: the quiet loop
await org.goto(`${B}/app/evenements/${F}/parametres`, { waitUntil: "networkidle0" });
await org.evaluate(() => { const s = document.getElementById("music"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "recueil"); s.dispatchEvent(new Event("change", { bubbles: true })); [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Enregistrer").click(); });
await waitText(org, "Modifications enregistrées");
const h = await ctx(); await h.goto(`${B}/e/${seed.funeral_slug}`, { waitUntil: "networkidle0" });
await h.click(".intro .btn"); await new Promise((r) => setTimeout(r, 3000));
const hv = await h.evaluate(() => { const a = document.querySelector("audio"); return { playing: !a.paused, vol: Math.round(a.volume * 100) / 100, src: a.getAttribute("src") }; });
ok("hommage: the quiet loop plays at a low volume", hv.playing && hv.src === "/music/recueil.mp3" && hv.vol <= 0.31, JSON.stringify(hv));

// ---- the Status video
const t0 = Date.now(); fs.writeFileSync("/tmp/e2e-w.mp4", await curl(`/app/evenements/${W}/statut.mp4`)); const t1 = (Date.now() - t0) / 1000;
const wi = probe("/tmp/e2e-w.mp4", "stream=codec_name,width,height,duration,r_frame_rate");
ok(`video (wedding, with music): H.264 720x1280 30fps 12s and an audio track, rendered in ${t1.toFixed(1)}s`, /h264,720,1280/.test(wi) && /aac/.test(wi) && /12\.0/.test(wi) && fs.statSync("/tmp/e2e-w.mp4").size < 5_000_000, wi + " " + t1);
const t2 = Date.now(); await curl(`/app/evenements/${W}/statut.mp4`); ok("video: asking again is instant (kept for 15 minutes)", Date.now() - t2 < 2500, Date.now() - t2);
fs.writeFileSync("/tmp/e2e-f.mp4", await curl(`/app/evenements/${F}/statut.mp4`));
ok("video (hommage, with the quiet loop): also has audio and the same size", /aac/.test(probe("/tmp/e2e-f.mp4", "stream=codec_name")) && /720,1280/.test(probe("/tmp/e2e-f.mp4", "stream=width,height")));
await org.goto(`${B}/app/evenements/${F}/parametres`, { waitUntil: "networkidle0" });
await org.evaluate(() => { const s = document.getElementById("music"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, ""); s.dispatchEvent(new Event("change", { bubbles: true })); [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Enregistrer").click(); });
await waitText(org, "Modifications enregistrées");
fs.writeFileSync("/tmp/e2e-f2.mp4", await curl(`/app/evenements/${F}/statut.mp4`));
ok("video: music switched off means a silent video (no audio track)", !/aac/.test(probe("/tmp/e2e-f2.mp4", "stream=codec_name")));
ok("video: closed to someone who is not signed in", execSync(`curl -s -o /dev/null -w "%{http_code}" -H "Host: eventafrik.localhost:8080" http://127.0.0.1:8080/app/evenements/${W}/statut.mp4`, { encoding: "utf8" }) === "401");
ok("video: a bad id is a 404", execSync(`curl -s -o /dev/null -w "%{http_code}" -H "Host: eventafrik.localhost:8080" -H "Cookie: ${execSync("true") && ""}" http://127.0.0.1:8080/app/evenements/abc/statut.mp4`, { encoding: "utf8" }) === "404");
// the button
await org.goto(`${B}/app/evenements/${W}`, { waitUntil: "networkidle0" });
await click(org, "Vidéo animée pour mon statut");
ok("video button: says it is working, then that the file is ready", await waitText(org, "Préparation de la vidéo") && await waitText(org, "Vidéo prête", 90000));

// ---- the link-preview picture with the photo
await org.goto(`${B}/app/evenements/${W}/parametres`, { waitUntil: "networkidle0" });
await org.evaluate(async () => { const c = document.createElement("canvas"); c.width = 2400; c.height = 1800; const g = c.getContext("2d"); g.fillStyle = "#c1272d"; g.fillRect(0, 0, 2400, 1800); g.fillStyle = "#fff"; g.font = "bold 300px sans-serif"; g.fillText("PHOTO", 700, 1000); const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9)); const dt = new DataTransfer(); dt.items.add(new File([b], "p.jpg", { type: "image/jpeg" })); const i = document.getElementById("photo-input"); i.files = dt.files; i.dispatchEvent(new Event("change", { bubbles: true })); });
await waitText(org, "Photo enregistrée");
fs.writeFileSync("/tmp/e2e-og.png", await curl(`/e/${seed.wedding_slug}/opengraph-image`));
const og = probe("/tmp/e2e-og.png", "stream=codec_name,width,height");
const pix = (x, y) => execSync(`ffmpeg -loglevel error -i /tmp/e2e-og.png -vf "crop=1:1:${x}:${y},format=rgb24" -f rawvideo -frames:v 1 - | xxd -p`, { encoding: "utf8" }).trim();
const inside = pix(880, 230), outside = pix(100, 100);
ok("link preview: a 1200x630 picture with the photo in it (red inside the circle, the card's blue outside)", /png,1200,630/.test(og) && inside.startsWith("c2") && outside === "141b4d", og + " inside=" + inside + " outside=" + outside);
fs.writeFileSync("/tmp/e2e-og2.png", await curl(`/e/${seed.funeral_slug}/opengraph-image`)); // the funeral has no photo
ok("link preview: an event without a photo keeps the plain layout", /png,1200,630/.test(probe("/tmp/e2e-og2.png", "stream=codec_name,width,height")));
// a file that passes the header check but cannot be decoded must never break the preview
const bad = "/tmp/e2e-bad.webp"; fs.writeFileSync(bad, Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x40, 0x04, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(1100, 7)]));
const put = execSync(`curl -s -o /dev/null -w "%{http_code}" -X PUT -H "Host: eventafrik.localhost:8080" -H "Origin: http://eventafrik.localhost:8080" -H "Cookie: ${await cookie()}" -H "Content-Type: application/octet-stream" --data-binary @${bad} http://127.0.0.1:8080/app/evenements/${W}/photo`, { encoding: "utf8" });
const ogBad = await curl(`/e/${seed.wedding_slug}/opengraph-image`);
ok("link preview: a corrupt photo falls back to the plain layout (still a valid PNG)", put === "200" && ogBad.slice(0, 4).toString("hex") === "89504e47", put);
await org.evaluate(() => fetch(`/app/evenements/${location.pathname.split("/")[3]}/photo`, { method: "DELETE" }));

ok("no script, hydration or CSP errors anywhere", errs.length === 0, errs.join(" | "));
await browser.close(); console.log(`\n${pass} passed, ${fails} failed`);
