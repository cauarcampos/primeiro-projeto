// Detector de fala (VAD) que roda no próprio celular, sobre o microfone da chamada (já com
// cancelamento de eco). Converte para 16 kHz e entrega cada frase quando a pessoa faz uma pausa.
// Só a fala sai do aparelho para transcrição; silêncio e ruído ficam aqui.

const OUT_RATE = 16000;
const FRAME = 320; // 20 ms a 16 kHz

class SpeechSegmenter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / OUT_RATE;
    this.acc = 0;
    this.sum = 0;
    this.n = 0;
    this.frame = new Float32Array(FRAME);
    this.fi = 0;
    this.noise = 0.004;
    this.pre = [];          // ~300 ms antes do início da fala
    this.seg = [];
    this.speaking = false;
    this.speechFrames = 0;
    this.silence = 0;
    this.enabled = true;
    this.minSilence = 30;   // 600 ms de pausa encerram a frase
    this.maxFrames = 400;   // frases longas são cortadas em 8 s
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.enabled === "boolean") {
        this.enabled = e.data.enabled;
        if (!this.enabled) this.reset();
      }
      if (e.data && typeof e.data.minSilenceMs === "number") this.minSilence = Math.max(10, e.data.minSilenceMs / 20);
    };
  }

  reset() {
    this.pre = []; this.seg = []; this.speaking = false; this.speechFrames = 0; this.silence = 0;
  }

  emit() {
    if (this.speechFrames >= 12) { // ao menos ~240 ms de fala
      const keep = Math.max(0, this.seg.length - Math.max(0, this.silence - 10));
      const frames = this.seg.slice(0, keep);
      const out = new Float32Array(frames.length * FRAME);
      frames.forEach((f, i) => out.set(f, i * FRAME));
      this.port.postMessage({ type: "segment", audio: out }, [out.buffer]);
    }
    this.reset();
    this.port.postMessage({ type: "state", speaking: false });
  }

  onFrame(f) {
    let e = 0;
    for (let i = 0; i < FRAME; i++) e += f[i] * f[i];
    const rms = Math.sqrt(e / FRAME);
    const isSpeech = rms > Math.max(this.noise * 3.2, 0.012);
    if (!isSpeech) this.noise = this.noise * 0.995 + rms * 0.005; // acompanha o ruído de fundo
    if (!this.enabled) return;

    if (!this.speaking) {
      this.pre.push(f);
      if (this.pre.length > 15) this.pre.shift();
      if (isSpeech) {
        this.speechFrames++;
        if (this.speechFrames >= 3) {
          this.speaking = true;
          this.seg = this.pre.slice();
          this.pre = [];
          this.silence = 0;
          this.port.postMessage({ type: "state", speaking: true });
        }
      } else this.speechFrames = 0;
      return;
    }
    this.seg.push(f);
    if (isSpeech) { this.speechFrames++; this.silence = 0; } else this.silence++;
    if (this.silence >= this.minSilence || this.seg.length >= this.maxFrames) this.emit();
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      // reamostragem simples por média (filtro passa-baixa grosseiro)
      this.sum += ch[i];
      this.n++;
      this.acc += 1;
      if (this.acc >= this.ratio) {
        this.acc -= this.ratio;
        this.frame[this.fi++] = this.sum / this.n;
        this.sum = 0; this.n = 0;
        if (this.fi === FRAME) { this.onFrame(this.frame); this.frame = new Float32Array(FRAME); this.fi = 0; }
      }
    }
    return true;
  }
}

registerProcessor("speech-segmenter", SpeechSegmenter);
