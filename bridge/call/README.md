# BRIDGE Chamada

Chamada de vídeo entre dois celulares, com **legenda traduzida em tempo real** português ⇄ ucraniano.
Funciona no navegador do iPhone (Safari) e do Android (Chrome), e pode ser instalado na tela inicial.
Tudo em planos gratuitos da Cloudflare.

## Como funciona

```
 Celular do Cauã (escolheu Português)                     Celular da Kateryna (escolheu Українська)
 câmera + microfone ──── vídeo e voz, direto e criptografado (WebRTC) ────► tela dela
 microfone → detector de fala → frase em português                        legenda em ucraniano
                 │                                                                ▲
                 └──► Cloudflare Workers AI: Whisper (transcreve) + Gemma 4 (traduz)
                      └──► legenda volta ao celular do Cauã ──── canal de dados da chamada ────┘
```

- Na entrada, cada um escolhe quem é. Isso define o idioma em que o celular **ouve** o dono e o idioma da interface.
- Cada celular só transcreve a voz do próprio dono. Assim o idioma é sempre conhecido, o áudio sai limpo,
  com cancelamento de eco, e não há confusão entre as duas vozes.
- A tradução usa as últimas falas como contexto e sabe que ele é homem e ela é mulher. O português sai do Brasil
  e o ucraniano usa o "ти" íntimo. Palavras duvidosas aparecem em "Confira".
- Números e dias da semana são conferidos. Se a tradução trocar algum, o servidor usa um segundo tradutor
  (m2m100) ou marca a legenda com "≈".

## Segurança

| O quê | Como está protegido |
|---|---|
| Vídeo, voz e legendas entre os celulares | WebRTC (DTLS-SRTP), de ponta a ponta. Mesmo passando por um servidor de retransmissão, segue cifrado. |
| Mensagens que montam a chamada | Cifradas com AES-GCM, com chave derivada do **código do casal** (PBKDF2, 250 mil iterações). O servidor só repassa e não consegue ler nem trocar as chaves da chamada. |
| Acesso ao app e à IA | Só com o código do casal. O servidor guarda apenas um hash de um valor derivado dele. |
| Conferir que ninguém está no meio | Em Ajustes aparece um **código de segurança** de 6 dígitos, que deve ser igual nos dois celulares. |
| O que **sai** dos celulares | Só os trechos em que cada um fala (áudio) e o texto deles, enviados ao Workers AI da Cloudflare para transcrever e traduzir. O BRIDGE não grava nada. A política de retenção da Cloudflare não foi verificada aqui. |
| No celular | Fica guardada a chave derivada do código (para não precisar digitar sempre). Quem desbloquear o celular consegue usá-la. "Trocar pessoa ou código" apaga essa chave. |

## Publicar (uma vez, no seu computador Windows)

1. Instale o **Node.js LTS**: https://nodejs.org
2. Crie uma conta gratuita na **Cloudflare**: https://dash.cloudflare.com/sign-up
3. Na pasta `bridge\call`, dê dois cliques em **`publicar.bat`**:
   - o navegador abre para você entrar na Cloudflare;
   - você cria o **código do casal** (uma frase que só vocês dois sabem);
   - no fim aparece o endereço do BRIDGE (`https://bridge.<seu-nome>.workers.dev`).
4. Mande o endereço e o código do casal para a Kateryna **por um canal seguro**, por exemplo em pessoa ou por
   mensagem temporária. O código nunca deve ser enviado junto com o endereço.

## Usar

1. Abra o endereço no Safari (iPhone) ou no Chrome (Android) e adicione à tela inicial.
2. Escolha quem você é, digite o código do casal e toque em **Entrar**. Permita câmera e microfone.
3. Quando os dois estiverem dentro, a chamada começa sozinha.
4. Controles: microfone, câmera, **legendas** (desligar economiza a cota de IA), trocar câmera e encerrar.
   Em "•••": só tradução ou original + tradução, tamanho da letra, código de segurança e a conversa da chamada.

## Testado e não testado

**Testado aqui** (servidor local + dois navegadores Chromium com câmera e microfone simulados, IA simulada),
com `npm run e2e`:
- código errado é recusado;
- a chamada conecta nos dois sentidos, e o vídeo da outra pessoa chega;
- a fala real, de gravações de nativos, vira frases e a legenda chega traduzida ao outro celular, nos dois sentidos;
- o código de segurança é igual nos dois aparelhos;
- quando um sai, o outro é avisado.

Regras de texto (alucinações, conferência de fatos, prompt): `npm test`.

**Não testado:**
- **iPhone e Android de verdade.** Os testes rodam em Chromium no Linux.
- **A IA real** (Whisper e Gemma 4 no Workers AI). Ela só funciona depois de publicada na sua conta.
- **Cota grátis da Cloudflare.** Não consegui confirmar os limites atuais. Se a cota do dia acabar, as legendas
  param até o dia seguinte, mas a chamada continua.
- **Redes móveis entre países.** Algumas operadoras não deixam os celulares se ligarem direto. Nesse caso é
  preciso um servidor de retransmissão (TURN). O código já aceita o TURN da Cloudflare (segredos `TURN_KEY_ID` e
  `TURN_KEY_TOKEN`), mas isso não foi testado. Se a chamada não conectar no 4G/5G, teste pelo Wi-Fi e me avise.

## Limites dos celulares

- No iPhone, o Safari pausa câmera e microfone quando o app vai para segundo plano ou a tela apaga. Mantenha o
  BRIDGE aberto durante a chamada (o app pede para a tela não apagar).
- Não captura chamadas de outros apps (Instagram, WhatsApp): iOS e Android não permitem.

## Desenvolvimento

```bash
npm install
npx wrangler dev -c wrangler.test.toml      # servidor local com IA simulada (.dev.vars: FAKE_AI=1, AUTH_HASH=…)
npm test                                     # regras de texto
NODE_PATH=$(npm root -g) npm run e2e         # chamada completa entre dois navegadores
```
