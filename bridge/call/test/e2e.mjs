// Teste de ponta a ponta: dois "celulares" (Chromium com câmera e microfone simulados) fazem a
// chamada pelo servidor local (`npx wrangler dev -c wrangler.test.toml`, IA simulada) e cada um
// precisa receber a legenda da fala do outro.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = process.env.BRIDGE_URL || "http://127.0.0.1:8787";
const PASS = process.env.BRIDGE_PASS || "teste-do-casal-123";
const SHOTS = process.env.SHOTS || "";
const fail = (m) => { console.error("FALHOU:", m); process.exitCode = 1; };

async function phone(role, wav) {
  const browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`, "--autoplay-policy=no-user-gesture-required"],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => fail(`${role}: erro de script: ${e.message}`));
  await page.goto(BASE);
  return { browser, page };
}

async function enter(page, role, pass) {
  await page.click(role === "pt" ? "#rolePt" : "#roleUk");
  await page.fill("#passInput", pass);
  await page.click("#enterBtn");
}

const A = await phone("pt", "/home/user/samples/fake_pt.wav");
const B = await phone("uk", "/home/user/samples/fake_uk.wav");
try {
  // código errado é recusado
  await enter(A.page, "pt", "codigo-errado-999");
  await A.page.waitForSelector("#setupError:not([hidden])", { timeout: 15000 });
  console.log("ok  código errado recusado:", (await A.page.textContent("#setupError")).trim());
  if (SHOTS) await A.page.screenshot({ path: `${SHOTS}/setup.png` });

  await A.page.fill("#passInput", PASS);
  await A.page.click("#enterBtn");
  await A.page.waitForSelector("#callScreen:not([hidden])", { timeout: 20000 });
  console.log("ok  Cauã entrou e espera:", await A.page.textContent("#connText"));
  if (SHOTS) await A.page.screenshot({ path: `${SHOTS}/waiting.png` });

  await enter(B.page, "uk", PASS);
  await B.page.waitForSelector("#callScreen:not([hidden])", { timeout: 20000 });

  for (const [n, p] of [["Cauã", A.page], ["Kateryna", B.page]]) {
    await p.waitForFunction(() => window.__bridge.S.pc?.connectionState === "connected", null, { timeout: 30000 });
    await p.waitForFunction(() => document.getElementById("remoteVideo").videoWidth > 0, null, { timeout: 15000 });
    console.log(`ok  ${n}: chamada conectada, vídeo da outra pessoa chegando —`, await p.textContent("#connText"));
  }

  // legenda: cada um fala (áudio do arquivo) e o outro recebe a tradução
  await A.page.waitForSelector(".line.uk .tr", { timeout: 40000 });
  await B.page.waitForSelector(".line.pt .tr", { timeout: 40000 });
  const aSees = await A.page.textContent(".line.uk .tr");
  const bSees = await B.page.textContent(".line.pt .tr");
  console.log("ok  Cauã vê a legenda da Kateryna:", aSees);
  console.log("ok  Kateryna vê a legenda do Cauã:", bSees);
  if (!aSees.includes("[pt]")) fail("legenda para o Cauã não veio traduzida para português");
  if (!bSees.includes("[uk]")) fail("legenda para a Kateryna não veio traduzida para ucraniano");

  await A.page.click("#menuBtn"); await B.page.click("#menuBtn");
  const ca = await A.page.textContent("#safetyCode"), cb = await B.page.textContent("#safetyCode");
  console.log(`ok  código de segurança: Cauã ${ca} · Kateryna ${cb}`);
  if (ca !== cb || ca.includes("—")) fail("códigos de segurança diferentes");
  if (SHOTS) { await A.page.screenshot({ path: `${SHOTS}/menu_pt.png` }); await B.page.screenshot({ path: `${SHOTS}/menu_uk.png` }); }
  await A.page.click("#menuClose"); await B.page.click("#menuClose");
  if (SHOTS) { await A.page.screenshot({ path: `${SHOTS}/call_pt.png` }); await B.page.screenshot({ path: `${SHOTS}/call_uk.png` }); }

  // a outra pessoa sai → aviso
  await B.page.click("#endBtn");
  await A.page.waitForFunction(() => !document.getElementById("waiting").hidden, null, { timeout: 15000 });
  console.log("ok  Kateryna saiu e o Cauã foi avisado:", await A.page.textContent("#connText"));
} catch (e) {
  fail(e.message);
} finally {
  await A.browser.close();
  await B.browser.close();
}
console.log(process.exitCode ? "\nRESULTADO: FALHOU" : "\nRESULTADO: TUDO OK");
