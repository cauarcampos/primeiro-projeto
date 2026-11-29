// Publica o BRIDGE na sua conta gratuita da Cloudflare e define o código do casal.
// Uso: node configurar.mjs   (ou dois cliques em publicar.bat no Windows)
import { spawn } from "node:child_process";
import { createHash, pbkdf2Sync } from "node:crypto";
import readline from "node:readline";

const run = (args, { input, capture } = {}) =>
  new Promise((resolve, reject) => {
    const p = spawn("npx", ["--yes", "wrangler@4.169.0", ...args], {
      shell: process.platform === "win32",
      stdio: [input ? "pipe" : "inherit", capture ? "pipe" : "inherit", "inherit"],
    });
    let out = "";
    if (capture) p.stdout.on("data", (d) => { out += d; process.stdout.write(d); });
    if (input) { p.stdin.write(input); p.stdin.end(); }
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`wrangler ${args[0]} terminou com erro (${code})`))));
  });

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); else rl.output.write("*"); };
    rl.question(question, (a) => { rl.close(); process.stdout.write("\n"); resolve(a); });
  });
}

console.log("\n=== BRIDGE: publicação na Cloudflare (plano gratuito) ===\n");
console.log("1) Vai abrir o navegador para você entrar na sua conta Cloudflare (crie uma grátis se não tiver).");
await run(["login"]);

let pass = "";
for (;;) {
  pass = await askHidden("\n2) Crie o CÓDIGO DO CASAL (mínimo 8 caracteres; os dois vão digitar no celular): ");
  if (pass.length < 8) { console.log("   Muito curto. Use pelo menos 8 caracteres (uma frase é ótimo)."); continue; }
  const again = await askHidden("   Digite de novo para confirmar: ");
  if (again === pass) break;
  console.log("   Os dois não são iguais. Vamos de novo.");
}
const auth = pbkdf2Sync(pass.normalize("NFC"), "bridge/v1/auth", 250000, 32, "sha256").toString("hex");
const authHash = createHash("sha256").update(auth).digest("hex");

console.log("\n3) Publicando o app…");
const out = await run(["deploy"], { capture: true });
console.log("\n4) Guardando a proteção do código do casal no servidor…");
await run(["secret", "put", "AUTH_HASH"], { input: authHash + "\n" });

const url = (out.match(/https:\/\/[^\s]+\.workers\.dev/) || [])[0] || "(veja o endereço .workers.dev acima)";
console.log(`
=== PRONTO ===
Endereço do BRIDGE:  ${url}

Nos dois celulares:
  1. Abra esse endereço no Safari (iPhone) ou no Chrome (Android).
  2. Adicione à tela inicial (iPhone: Compartilhar → Adicionar à Tela de Início;
     Android: menu ⋮ → Adicionar à tela inicial / Instalar app).
  3. Abra pelo ícone, escolha quem você é, digite o código do casal e toque em Entrar.
O código do casal não fica guardado em lugar nenhum além da cabeça de vocês: o servidor só tem um "resumo" dele.
`);
