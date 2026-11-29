// BRIDGE Chamada — app do celular (iPhone e Android, no navegador ou instalado na tela inicial).
//
// Fluxo: cada celular escuta só a voz do próprio dono → detecta a frase (vad-worklet.js) →
// transcreve no idioma escolhido → traduz → manda a legenda pelo canal de dados da chamada.
// Vídeo, voz e legendas vão de celular para celular (WebRTC, DTLS-SRTP). A sinalização que monta a
// chamada é cifrada com AES-GCM usando a chave derivada do código do casal: o servidor não consegue
// ler nem trocar as chaves da chamada.

const $ = (id) => document.getElementById(id);
const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------------- textos (a interface fala o idioma de quem usa) ----------------
const T = {
  pt: {
    sub: "Chamada com legenda traduzida · Português ⇄ Українська",
    who: "Quem é você?", pass: "Código do casal",
    passPh: "o mesmo código nos dois celulares",
    passHint: "Use o mesmo código nos dois celulares (mínimo 8 caracteres). Ele protege a chamada: sem ele ninguém entra nem lê as legendas.",
    privacy: "Vídeo e voz vão direto de um celular ao outro, criptografados. Para criar a legenda, só os trechos em que você fala são enviados ao serviço de IA da Cloudflare, que transcreve e traduz. O BRIDGE não grava nada.",
    enter: "Entrar", entering: "Entrando…",
    waitTitle: (n) => `Aguardando ${n}…`, waitText: (n) => `Quando ${n} abrir o BRIDGE, a chamada começa sozinha.`,
    connecting: "Conectando…", online: (n) => `${n} está online`, inCall: (n) => `Em chamada com ${n}`,
    offline: "Sem conexão com o servidor — tentando de novo…", left: (n) => `${n} saiu da chamada`,
    badPass: "Código do casal incorreto ou servidor não configurado.",
    noMedia: "Permita câmera e microfone para fazer a chamada (Ajustes do navegador).",
    you: "Eu", settings: "Ajustes", show: "Mostrar", both: "Original + tradução", only: "Só tradução", size: "Letra",
    safety: "Código de segurança", safetyHint: "Confira com a outra pessoa: os dois celulares devem mostrar o mesmo número. Se for igual, ninguém está no meio da chamada.",
    history: "Conversa", forget: "Trocar pessoa ou código", ok: "OK",
    ccOff: "Legendas desligadas: sua fala não é enviada para tradução.", ccOn: "Legendas ligadas.",
    sttFail: "Não consegui transcrever a última frase. Continuando…", trFail: "Não consegui traduzir a última frase.",
    check: "Confira", speaking: (n) => `${n} está falando…`, langLabel: { pt: "Português", uk: "Ucraniano" },
    noTurn: "Não foi possível conectar os dois celulares por estas redes. Tente pelo Wi-Fi.",
  },
  uk: {
    sub: "Відеодзвінок із перекладеними субтитрами · Українська ⇄ Português",
    who: "Хто ви?", pass: "Код пари",
    passPh: "однаковий код на обох телефонах",
    passHint: "Введіть однаковий код на обох телефонах (щонайменше 8 символів). Він захищає дзвінок: без нього ніхто не зможе увійти чи прочитати субтитри.",
    privacy: "Відео й голос передаються напряму з телефона на телефон у зашифрованому вигляді. Для субтитрів лише фрагменти, де ви говорите, надсилаються до сервісу ШІ Cloudflare, який розпізнає й перекладає їх. BRIDGE нічого не записує.",
    enter: "Увійти", entering: "Вхід…",
    waitTitle: (n) => `Очікуємо ${n}…`, waitText: (n) => `Коли ${n} відкриє BRIDGE, дзвінок почнеться автоматично.`,
    connecting: "Підключення…", online: (n) => `${n} у мережі`, inCall: (n) => `Дзвінок із ${n}`,
    offline: "Немає зʼєднання із сервером — пробуємо знову…", left: (n) => `${n} вийшов із дзвінка`,
    badPass: "Неправильний код пари або сервер не налаштовано.",
    noMedia: "Дозвольте доступ до камери й мікрофона (налаштування браузера).",
    you: "Я", settings: "Налаштування", show: "Показувати", both: "Оригінал + переклад", only: "Лише переклад", size: "Шрифт",
    safety: "Код безпеки", safetyHint: "Звірте з іншою людиною: на обох телефонах має бути однакове число. Якщо збігається — ніхто не втручається в дзвінок.",
    history: "Розмова", forget: "Змінити людину або код", ok: "OK",
    ccOff: "Субтитри вимкнено: ваше мовлення не надсилається на переклад.", ccOn: "Субтитри увімкнено.",
    sttFail: "Не вдалося розпізнати останню фразу. Продовжуємо…", trFail: "Не вдалося перекласти останню фразу.",
    check: "Перевірте", speaking: (n) => `${n} говорить…`, langLabel: { pt: "Португальська", uk: "Українська" },
    noTurn: "Не вдалося зʼєднати телефони через ці мережі. Спробуйте через Wi-Fi.",
  },
};

// ---------------- estado ----------------
const store = {
  get(k, d) { try { const v = localStorage.getItem("bridge.call." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("bridge.call." + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem("bridge.call." + k); } catch {} },
};
const S = {
  role: store.get("role", null),            // "pt" | "uk"
  secret: store.get("secret", null),        // {auth, keyRaw} derivados do código (o código não é guardado)
  names: { pt: "Cauã", uk: "Kateryna" },
  onlyTrans: store.get("onlyTrans", false),
  scale: store.get("scale", 1),
  cc: true,
  key: null,
  ws: null,
  pc: null,
  dc: null,
  local: null,
  facing: "user",
  partnerHere: false,
  makingOffer: false,
  ignoreOffer: false,
  history: [],
  queue: Promise.resolve(),
  vadNode: null,
  audioCtx: null,
  wakeLock: null,
  retry: 0,
  iceServers: null,
};
const other = (r) => (r === "pt" ? "uk" : "pt");
const t = () => T[S.role || "pt"];
const partnerName = () => S.names[other(S.role)];

// ---------------- criptografia (WebCrypto) ----------------
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function deriveSecrets(passphrase) {
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  const bits = (salt) => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 250000 }, base, 256);
  const [auth, keyRaw] = await Promise.all([bits("bridge/v1/auth"), bits("bridge/v1/e2e")]);
  return { auth: hex(auth), keyRaw: b64(keyRaw) };
}

async function importKey() {
  S.key = await crypto.subtle.importKey("raw", unb64(S.secret.keyRaw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode("bridge-signal") }, S.key, enc.encode(JSON.stringify(obj)));
  return JSON.stringify({ iv: b64(iv), e: b64(data) });
}

async function open(msg) {
  const { iv, e } = JSON.parse(msg);
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: enc.encode("bridge-signal") }, S.key, unb64(e));
  return JSON.parse(dec.decode(data));
}

// ---------------- interface ----------------
function toast(text, ms = 4500) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), ms);
}

function setConn(kind, text) {
  $("connDot").className = "dot " + kind;
  $("connText").textContent = text;
}

function applyTexts() {
  const x = t();
  document.documentElement.lang = S.role === "uk" ? "uk" : "pt-BR";
  $("tSub").textContent = x.sub;
  $("tWho").textContent = x.who;
  $("tPass").textContent = x.pass;
  $("passInput").placeholder = x.passPh;
  $("tPassHint").textContent = x.passHint;
  $("tPrivacy").textContent = x.privacy;
  $("enterBtn").textContent = x.enter;
  $("waitTitle").textContent = x.waitTitle(partnerName());
  $("waitText").textContent = x.waitText(partnerName());
  $("tSettings").textContent = x.settings;
  $("tShow").textContent = x.show;
  $("modeBoth").textContent = x.both;
  $("modeTrans").textContent = x.only;
  $("tSize").textContent = x.size;
  $("tSafety").textContent = x.safety;
  $("tSafetyHint").textContent = x.safetyHint;
  $("tHistory").textContent = x.history;
  $("forgetBtn").textContent = x.forget;
  $("menuClose").textContent = x.ok;
  $("rolePt").setAttribute("aria-pressed", String(S.role === "pt"));
  $("roleUk").setAttribute("aria-pressed", String(S.role === "uk"));
  $("modeBoth").setAttribute("aria-pressed", String(!S.onlyTrans));
  $("modeTrans").setAttribute("aria-pressed", String(S.onlyTrans));
  document.body.classList.toggle("only-trans", S.onlyTrans);
  document.documentElement.style.setProperty("--sub-scale", String(S.scale));
}

function updateEnter() {
  $("enterBtn").disabled = !(S.role && ($("passInput").value.length >= 8 || S.secret));
}

// legenda na tela: a da outra pessoa (traduzida para mim) em destaque, a minha pequena
function showLine(item) {
  const box = $("subs");
  const line = document.createElement("div");
  const mine = item.lang === S.role;
  line.className = `line ${item.lang}${mine ? " mine" : ""}`;
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = mine ? t().you : S.names[item.lang];
  line.append(meta);
  if (mine) {
    const tr = document.createElement("div");
    tr.className = "tr";
    tr.textContent = item.orig;
    line.append(tr);
  } else {
    const orig = document.createElement("div");
    orig.className = "orig";
    orig.textContent = item.orig;
    const tr = document.createElement("div");
    tr.className = "tr";
    tr.textContent = (item.confidence === "baixa" ? "≈ " : "") + (item.trans || "…");
    line.append(orig, tr);
    if (item.doubts?.length) {
      const d = document.createElement("div");
      d.className = "doubt";
      d.textContent = `${t().check}: ${item.doubts.join(" · ")}`;
      line.append(d);
    }
  }
  box.append(line);
  while (box.children.length > 3) box.firstElementChild.remove();
  const ttl = mine ? 6000 : 12000;
  setTimeout(() => line.classList.add("fading"), ttl);
  setTimeout(() => line.remove(), ttl + 500);
  addHistory(item);
}

function addHistory(item) {
  S.history.push(item);
  if (S.history.length > 300) S.history.shift();
  const h = $("history");
  const el = document.createElement("div");
  el.className = "item " + item.lang;
  const a = document.createElement("div");
  a.textContent = `${item.lang === S.role ? t().you : S.names[item.lang]}: ${item.orig}`;
  const b = document.createElement("div");
  b.className = "t";
  b.textContent = item.trans || "";
  el.append(a, b);
  h.prepend(el);
}

// ---------------- API do servidor ----------------
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { ...(opts.headers || {}), "x-bridge-auth": S.secret.auth } });
  if (r.status === 401) throw Object.assign(new Error("auth"), { code: 401 });
  if (!r.ok) throw Object.assign(new Error("http " + r.status), { code: r.status });
  return r.json();
}

function wav16(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

// cada frase entra numa fila: legendas saem na ordem em que foram faladas
function onSegment(samples) {
  if (!S.cc || micMuted()) return;
  S.queue = S.queue.then(() => processSegment(samples)).catch(() => {});
}

async function processSegment(samples) {
  const me = S.role;
  let stt;
  try {
    const names = encodeURIComponent(`${S.names.pt}, ${S.names.uk}`);
    stt = await api(`/api/stt?lang=${me}&names=${names}`, { method: "POST", body: wav16(samples), headers: { "content-type": "audio/wav" } });
  } catch (e) {
    if (e.code === 401) return onAuthError();
    toast(t().sttFail);
    return;
  }
  if (!stt.text) return;
  const item = { id: crypto.randomUUID(), lang: me, orig: stt.text, low: !!stt.low, ts: Date.now() };
  const context = S.history.slice(-6).map((h) => ({ lang: h.lang, text: h.orig }));
  showLine(item);
  try {
    const tr = await api("/api/translate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: item.orig, src: me, tgt: other(me), context, names: S.names }),
    });
    item.trans = tr.text;
    item.doubts = tr.doubts || [];
    item.confidence = item.low ? "baixa" : tr.confidence;
  } catch (e) {
    if (e.code === 401) return onAuthError();
    item.trans = "";
    toast(t().trFail);
  }
  sendData({ t: "sub", ...item });
}

// ---------------- chamada (WebRTC) ----------------
function sendData(obj) {
  if (S.dc && S.dc.readyState === "open") S.dc.send(JSON.stringify(obj));
}

function onData(ev) {
  let m;
  try { m = JSON.parse(ev.data); } catch { return; }
  if (m.t === "sub" && m.lang === other(S.role) && typeof m.orig === "string") {
    showLine({
      id: String(m.id || ""), lang: m.lang, orig: m.orig.slice(0, 2000), trans: String(m.trans || "").slice(0, 3000),
      doubts: Array.isArray(m.doubts) ? m.doubts.map(String).slice(0, 4) : [], confidence: m.confidence,
    });
  } else if (m.t === "hello" && m.names) {
    // o nome que a outra pessoa usa para si mesma
    const n = String(m.names[other(S.role)] || "").slice(0, 40).trim();
    if (n) { S.names[other(S.role)] = n; applyTexts(); }
  }
}

async function getIce() {
  if (S.iceServers) return S.iceServers;
  try { S.iceServers = (await api("/api/ice")).iceServers; } catch { S.iceServers = [{ urls: "stun:stun.cloudflare.com:3478" }]; }
  return S.iceServers;
}

async function newPeer() {
  closePeer();
  const pc = new RTCPeerConnection({ iceServers: await getIce() });
  S.pc = pc;
  S.local.getTracks().forEach((tr) => pc.addTrack(tr, S.local));
  // canal de legendas criado igual nos dois lados (id fixo), sem depender de quem liga
  S.dc = pc.createDataChannel("subs", { negotiated: true, id: 0 });
  S.dc.onmessage = onData;
  S.dc.onopen = () => sendData({ t: "hello", names: { [S.role]: S.names[S.role] } });

  pc.ontrack = ({ streams }) => {
    const v = $("remoteVideo");
    if (v.srcObject !== streams[0]) v.srcObject = streams[0];
    v.play().catch(() => {});
  };
  pc.onicecandidate = ({ candidate }) => candidate && signal({ t: "cand", c: candidate });
  pc.onnegotiationneeded = async () => {
    try {
      S.makingOffer = true;
      await pc.setLocalDescription();
      signal({ t: "desc", d: pc.localDescription });
    } catch {} finally { S.makingOffer = false; }
  };
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    if (st === "connected") {
      $("waiting").hidden = true;
      setConn("on", t().inCall(partnerName()));
      updateSafetyCode();
    } else if (st === "failed") {
      setConn("bad", t().noTurn);
      pc.restartIce();
    } else if (st === "disconnected") {
      setConn("wait", t().connecting);
    }
  };
}

function closePeer() {
  try { S.dc?.close(); } catch {}
  try { S.pc?.close(); } catch {}
  S.pc = null; S.dc = null;
  $("remoteVideo").srcObject = null;
}

// negociação "perfeita" (MDN): quem fala ucraniano é o lado educado em caso de colisão
// mensagens são tratadas uma de cada vez, na ordem de chegada; se a conexão ainda não existe, esperam
let signalChain = Promise.resolve();
const pendingSignals = [];
function queueSignal(m) {
  signalChain = signalChain.then(() => (S.pc ? onSignal(m) : pendingSignals.push(m))).catch(() => {});
}
function drainSignals() {
  const items = pendingSignals.splice(0);
  for (const m of items) queueSignal(m);
}

async function onSignal(m) {
  const pc = S.pc;
  if (!pc) return;
  const polite = S.role === "uk";
  if (m.t === "desc") {
    const collision = m.d.type === "offer" && (S.makingOffer || pc.signalingState !== "stable");
    S.ignoreOffer = !polite && collision;
    if (S.ignoreOffer) return;
    await pc.setRemoteDescription(m.d);
    if (m.d.type === "offer") {
      await pc.setLocalDescription();
      signal({ t: "desc", d: pc.localDescription });
    }
  } else if (m.t === "cand") {
    try { await pc.addIceCandidate(m.c); } catch (e) { if (!S.ignoreOffer) throw e; }
  }
}

async function signal(obj) {
  if (S.ws && S.ws.readyState === WebSocket.OPEN) S.ws.send(await seal(obj));
}

function connectRoom() {
  setConn("wait", t().connecting);
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/api/ws?role=${S.role}`, ["bridge", S.secret.auth]);
  S.ws = ws;
  ws.onopen = () => { S.retry = 0; setConn("wait", t().waitTitle(partnerName())); };
  ws.onmessage = async (ev) => {
    let sys = null;
    try { const j = JSON.parse(ev.data); if (j.sys) sys = j; } catch {}
    if (sys) {
      if (sys.sys === "peer-joined" || sys.sys === "peer-present") {
        S.partnerHere = true;
        setConn("wait", t().online(partnerName()));
        await newPeer(); // os dois criam a conexão; a negociação resolve quem oferece
        drainSignals();
      } else if (sys.sys === "peer-left") {
        S.partnerHere = false;
        closePeer();
        $("waiting").hidden = false;
        setConn("wait", t().left(partnerName()));
      }
      return;
    }
    try { queueSignal(await open(ev.data)); } catch { /* mensagem que não abre com a nossa chave: ignorada */ }
  };
  ws.onclose = (ev) => {
    if (S.ws !== ws) return;
    if (ev.code === 4000) return; // substituído por outra aba/aparelho da mesma pessoa
    setConn("bad", t().offline);
    S.retry = Math.min(S.retry + 1, 6);
    setTimeout(() => S.ws === ws && connectRoom(), 1000 * 2 ** (S.retry - 1));
  };
}

async function updateSafetyCode() {
  try {
    const fp = (sdp) => (sdp.match(/a=fingerprint:\S+ (\S+)/) || [])[1] || "";
    const a = fp(S.pc.localDescription.sdp), b = fp(S.pc.remoteDescription.sdp);
    const both = [a, b].sort().join("|");
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(both)));
    const n = ((h[0] << 16) | (h[1] << 8) | h[2]) % 1000000;
    const s = String(n).padStart(6, "0");
    $("safetyCode").textContent = `${s.slice(0, 3)} ${s.slice(3)}`;
  } catch {}
}

// ---------------- mídia ----------------
function micMuted() {
  const a = S.local?.getAudioTracks()[0];
  return !a || !a.enabled;
}

async function startMedia() {
  S.local = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    video: { facingMode: S.facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
  });
  $("localVideo").srcObject = S.local;
  await startVad();
}

async function startVad() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  S.audioCtx = new Ctx();
  await S.audioCtx.audioWorklet.addModule("/vad-worklet.js");
  const src = S.audioCtx.createMediaStreamSource(new MediaStream([S.local.getAudioTracks()[0]]));
  const node = new AudioWorkletNode(S.audioCtx, "speech-segmenter");
  node.port.onmessage = (e) => {
    if (e.data.type === "segment") onSegment(e.data.audio);
  };
  src.connect(node);
  // o worklet precisa estar ligado ao destino para processar; sai em silêncio
  const mute = S.audioCtx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(S.audioCtx.destination);
  S.vadNode = node;
  if (S.audioCtx.state === "suspended") await S.audioCtx.resume();
}

async function keepAwake() {
  try { if (navigator.wakeLock && !S.wakeLock) S.wakeLock = await navigator.wakeLock.request("screen"); } catch {}
}

async function flipCamera() {
  S.facing = S.facing === "user" ? "environment" : "user";
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: S.facing, width: { ideal: 640 }, height: { ideal: 480 } } });
    const nt = s.getVideoTracks()[0];
    const old = S.local.getVideoTracks()[0];
    nt.enabled = old ? old.enabled : true;
    S.pc?.getSenders().find((x) => x.track && x.track.kind === "video")?.replaceTrack(nt);
    if (old) { S.local.removeTrack(old); old.stop(); }
    S.local.addTrack(nt);
    $("localVideo").srcObject = S.local;
    $("localVideo").classList.toggle("back", S.facing === "environment");
  } catch {}
}

// ---------------- entrada ----------------
async function enter() {
  const x = t();
  $("setupError").hidden = true;
  $("enterBtn").disabled = true;
  $("enterBtn").textContent = x.entering;
  try {
    const pass = $("passInput").value;
    if (pass) S.secret = await deriveSecrets(pass);
    await api("/api/check");
    await importKey();
    store.set("role", S.role);
    store.set("secret", S.secret);
  } catch (e) {
    $("setupError").textContent = e.code === 401 ? x.badPass : x.offline;
    $("setupError").hidden = false;
    $("enterBtn").textContent = x.enter;
    updateEnter();
    return;
  }
  try {
    await startMedia();
  } catch {
    $("setupError").textContent = x.noMedia;
    $("setupError").hidden = false;
    $("enterBtn").textContent = x.enter;
    updateEnter();
    return;
  }
  $("setupScreen").hidden = true;
  $("callScreen").hidden = false;
  applyTexts();
  keepAwake();
  connectRoom();
}

function onAuthError() {
  toast(t().badPass, 8000);
}

function forget() {
  store.del("secret");
  store.del("role");
  location.reload();
}

// ---------------- eventos ----------------
$("rolePt").addEventListener("click", () => { S.role = "pt"; applyTexts(); updateEnter(); });
$("roleUk").addEventListener("click", () => { S.role = "uk"; applyTexts(); updateEnter(); });
$("passInput").addEventListener("input", updateEnter);
$("passInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && !$("enterBtn").disabled) enter(); });
$("enterBtn").addEventListener("click", enter);
$("micBtn").addEventListener("click", () => {
  const a = S.local?.getAudioTracks()[0];
  if (!a) return;
  a.enabled = !a.enabled;
  $("micBtn").setAttribute("aria-pressed", String(!a.enabled));
});
$("camBtn").addEventListener("click", () => {
  const v = S.local?.getVideoTracks()[0];
  if (!v) return;
  v.enabled = !v.enabled;
  $("camBtn").setAttribute("aria-pressed", String(!v.enabled));
});
$("ccBtn").addEventListener("click", () => {
  S.cc = !S.cc;
  $("ccBtn").setAttribute("aria-pressed", String(S.cc));
  S.vadNode?.port.postMessage({ enabled: S.cc });
  toast(S.cc ? t().ccOn : t().ccOff);
});
$("flipBtn").addEventListener("click", flipCamera);
$("endBtn").addEventListener("click", () => {
  closePeer();
  try { S.ws?.close(); } catch {}
  S.ws = null;
  S.local?.getTracks().forEach((x) => x.stop());
  const ctx = S.audioCtx;
  S.audioCtx = null;
  ctx?.close().catch(() => {});
  location.reload();
});
$("menuBtn").addEventListener("click", () => { $("menu").hidden = false; });
$("menuClose").addEventListener("click", () => { $("menu").hidden = true; });
$("modeBoth").addEventListener("click", () => { S.onlyTrans = false; store.set("onlyTrans", false); applyTexts(); });
$("modeTrans").addEventListener("click", () => { S.onlyTrans = true; store.set("onlyTrans", true); applyTexts(); });
$("sizeDown").addEventListener("click", () => { S.scale = Math.max(0.8, +(S.scale - 0.1).toFixed(2)); store.set("scale", S.scale); applyTexts(); });
$("sizeUp").addEventListener("click", () => { S.scale = Math.min(1.8, +(S.scale + 0.1).toFixed(2)); store.set("scale", S.scale); applyTexts(); });
$("forgetBtn").addEventListener("click", forget);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { keepAwake(); resumeAudio(); }
});
// iOS só toca o áudio da outra pessoa depois de um toque na tela
document.addEventListener("click", resumeAudio);
function resumeAudio() {
  $("remoteVideo").play().catch(() => {});
  if (S.audioCtx && S.audioCtx.state === "suspended") S.audioCtx.resume().catch(() => {});
}

// já configurado: só falta tocar em Entrar (o navegador exige um toque para câmera e som)
applyTexts();
if (S.secret) $("passInput").placeholder = "••••••••";
updateEnter();

// para os testes automáticos
window.__bridge = { S, onSegment };
