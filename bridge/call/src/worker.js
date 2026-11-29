// BRIDGE Chamada — servidor (Cloudflare Worker).
//
// O servidor NÃO vê a chamada: vídeo, voz e legendas vão direto de um celular ao outro (WebRTC,
// criptografado ponta a ponta). Ele só:
//   1. entrega o app (arquivos em /public);
//   2. repassa a sinalização entre os dois celulares, cifrada com a chave do casal (ele não lê);
//   3. transcreve a fala de cada um (Whisper) e traduz (Gemma 4), no Workers AI da Cloudflare.
// Nada é gravado. Só quem sabe o código do casal consegue usar a API.

import { assessTranscript, factProblems, LANGS, parseTranslation, translationMessages } from "./text.js";

const STT_MODEL = "@cf/openai/whisper-large-v3-turbo";
const LLM_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const MT_MODEL = "@cf/meta/m2m100-1.2b";
const MAX_AUDIO_BYTES = 1_500_000; // ~45 s de WAV 16 kHz mono
const MAX_TEXT = 2000;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** O app manda um token derivado do código do casal; aqui só existe o hash dele (segredo AUTH_HASH). */
async function authorized(token, env) {
  if (!env.AUTH_HASH || !token || token.length > 200) return false;
  return safeEqual(await sha256Hex(token), String(env.AUTH_HASH).trim().toLowerCase());
}

function wsToken(req) {
  // navegadores não mandam cabeçalhos próprios em WebSocket: o token vai como subprotocolo
  const protos = (req.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((s) => s.trim());
  return protos.length === 2 && protos[0] === "bridge" ? protos[1] : "";
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function stt(req, env, url) {
  const lang = url.searchParams.get("lang");
  if (!LANGS[lang]) return json({ error: "idioma inválido" }, 400);
  const buf = await req.arrayBuffer();
  if (buf.byteLength < 1000) return json({ text: "", low: true, dropped: true });
  if (buf.byteLength > MAX_AUDIO_BYTES) return json({ error: "áudio muito longo" }, 413);
  if (env.FAKE_AI) {
    const secs = Math.round((buf.byteLength - 44) / 32000);
    return json({ text: `teste ${lang} ${secs}s`, low: false, dropped: false });
  }
  const names = String(url.searchParams.get("names") || "").slice(0, 200);
  const out = await env.AI.run(STT_MODEL, {
    audio: toBase64(buf),
    task: "transcribe",
    language: lang,
    vad_filter: true,
    beam_size: 5,
    condition_on_previous_text: false,
    initial_prompt: names || undefined,
    no_speech_threshold: 0.6,
    hallucination_silence_threshold: 1,
  });
  return json(assessTranscript(out));
}

async function machineTranslate(env, text, src, tgt) {
  const r = await env.AI.run(MT_MODEL, { text, source_lang: LANGS[src].m2m, target_lang: LANGS[tgt].m2m });
  return String(r?.translated_text || "").trim();
}

async function translate(req, env) {
  let body;
  try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }
  const { src, tgt } = body || {};
  const text = String(body?.text || "").slice(0, MAX_TEXT).trim();
  if (!LANGS[src] || !LANGS[tgt] || src === tgt || !text) return json({ error: "pedido inválido" }, 400);
  const context = Array.isArray(body.context)
    ? body.context.slice(-6).filter((c) => c && LANGS[c.lang]).map((c) => ({ lang: c.lang, text: String(c.text || "").slice(0, 400) }))
    : [];
  const names = { pt: String(body?.names?.pt || "").slice(0, 40), uk: String(body?.names?.uk || "").slice(0, 40) };

  if (env.FAKE_AI) return json({ text: `[${tgt}] ${text}`, doubts: [], confidence: "alta", engine: "fake" });

  let result = null;
  try {
    const out = await env.AI.run(LLM_MODEL, {
      messages: translationMessages({ text, src, tgt, context, names }),
      max_tokens: 500,
      temperature: 0.2,
      chat_template_kwargs: { enable_thinking: false },
    });
    const raw = out?.choices?.[0]?.message?.content ?? out?.response ?? "";
    result = parseTranslation(raw);
    if (result) result.engine = "gemma";
  } catch {
    result = null;
  }
  // conferência de fatos: se a IA trocou um número ou dia, tenta o tradutor literal
  const problems = result ? factProblems(text, result.text, src, tgt) : ["sem resposta"];
  if (problems.length) {
    try {
      const alt = await machineTranslate(env, text, src, tgt);
      if (alt && (!result || !factProblems(text, alt, src, tgt).length)) {
        result = { text: alt, doubts: result ? [] : [], confidence: result ? "media" : "media", engine: "m2m100" };
      } else if (result) {
        result.doubts = [...result.doubts, ...problems.map((p) => "confira " + p)].slice(0, 4);
        result.confidence = "baixa";
      }
    } catch {
      if (result) { result.doubts.push(...problems.map((p) => "confira " + p)); result.confidence = "baixa"; }
    }
  }
  if (!result) return json({ error: "tradução indisponível" }, 502);
  return json(result);
}

async function iceServers(env) {
  const stun = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
  // TURN (opcional): necessário quando as redes móveis não deixam os celulares se ligarem direto.
  if (env.TURN_KEY_ID && env.TURN_KEY_TOKEN) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.TURN_KEY_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ ttl: 86400 }),
      });
      if (r.ok) {
        const data = await r.json();
        const turn = data.iceServers;
        if (turn) return json({ iceServers: [...stun, ...(Array.isArray(turn) ? turn : [turn])], turn: true });
      }
    } catch {}
  }
  return json({ iceServers: stun, turn: false });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

    if (url.pathname === "/api/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return json({ error: "esperado WebSocket" }, 426);
      if (!(await authorized(wsToken(req), env))) return json({ error: "código do casal inválido" }, 401);
      const room = env.ROOM.get(env.ROOM.idFromName("casal"));
      return room.fetch(req);
    }

    if (!(await authorized(req.headers.get("x-bridge-auth"), env))) {
      return json({ error: "código do casal inválido" }, 401);
    }
    try {
      if (url.pathname === "/api/check") return json({ ok: true });
      if (url.pathname === "/api/ice") return iceServers(env);
      if (url.pathname === "/api/stt" && req.method === "POST") return await stt(req, env, url);
      if (url.pathname === "/api/translate" && req.method === "POST") return await translate(req, env);
    } catch (e) {
      // registra só o tipo do erro, nunca o conteúdo da conversa
      console.error("erro", url.pathname, e?.name || "Error");
      return json({ error: "falha temporária" }, 502);
    }
    return json({ error: "não encontrado" }, 404);
  },
};

/** Sala do casal: repassa mensagens (já cifradas pelos celulares) entre no máximo dois aparelhos. */
export class Room {
  constructor(state) {
    this.state = state;
  }

  async fetch(req) {
    const role = new URL(req.url).searchParams.get("role");
    if (role !== "pt" && role !== "uk") return json({ error: "papel inválido" }, 400);
    // um aparelho por pessoa: uma nova conexão substitui a antiga da mesma pessoa
    for (const ws of this.state.getWebSockets(role)) {
      try { ws.close(4000, "substituído"); } catch {}
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.state.acceptWebSocket(server, [role]);
    const other = role === "pt" ? "uk" : "pt";
    const others = this.state.getWebSockets(other);
    for (const ws of others) safeSend(ws, JSON.stringify({ sys: "peer-joined", role }));
    if (others.length) safeSend(server, JSON.stringify({ sys: "peer-present", role: other }));
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "bridge" } });
  }

  webSocketMessage(ws, msg) {
    if (typeof msg !== "string" || msg.length > 65536) return;
    const [role] = this.state.getTags(ws);
    const other = role === "pt" ? "uk" : "pt";
    for (const o of this.state.getWebSockets(other)) safeSend(o, msg);
  }

  webSocketClose(ws) {
    this.left(ws);
  }

  webSocketError(ws) {
    this.left(ws);
  }

  left(ws) {
    const [role] = this.state.getTags(ws);
    const other = role === "pt" ? "uk" : "pt";
    for (const o of this.state.getWebSockets(other)) safeSend(o, JSON.stringify({ sys: "peer-left", role }));
  }
}

function safeSend(ws, msg) {
  try { ws.send(msg); } catch {}
}
