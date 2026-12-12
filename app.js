// Browser voice client. The long-lived xAI key never comes here.
// Mic capture starts inside the button tap so Safari and Chrome will allow it.

const RATE = 24000;
const LIVE = new Set(["connecting", "listening", "thinking", "speaking"]);
const STATUS = {
  connecting: "Connecting…",
  listening: "Listening · tap to hang up",
  thinking: "Thinking…",
  speaking: "Speaking · tap to hang up",
};

const talk = document.getElementById("talk");
const statusEl = document.getElementById("status");
const captions = document.getElementById("captions");
const nameEl = document.getElementById("name");

const ui = {
  line(role, who) {
    const row = document.createElement("p");
    row.className = `line ${role}`;
    const label = document.createElement("span");
    label.className = "who";
    label.textContent = who;
    const said = document.createElement("span");
    said.className = "said";
    said.textContent = "…";
    row.append(label, said);
    captions.append(row);
    while (captions.children.length > 8) captions.firstChild.remove();
    this.scroll();
    return said;
  },
  scroll() {
    captions.scrollTop = captions.scrollHeight;
  },
  clear() {
    captions.replaceChildren();
  },
  render(voice) {
    const live = LIVE.has(voice.phase);
    document.body.dataset.state = voice.phase;
    talk.dataset.state = voice.phase;
    talk.dataset.live = live ? "true" : "false";
    talk.setAttribute("aria-label", live ? "Hang up" : `Tap to talk to ${voice.name}`);
    if (voice.phase === "error") statusEl.textContent = voice.message;
    else if (voice.phase === "idle") statusEl.textContent = `Tap to talk to ${voice.name}`;
    else statusEl.textContent = STATUS[voice.phase] || `Tap to talk to ${voice.name}`;
  },
};

async function loadName(voice) {
  try {
    const res = await fetch("/api/token");
    if (!res.ok) return;
    const data = await res.json();
    if (!data || typeof data.name !== "string") return;
    const name = data.name.trim();
    if (!name) return;
    voice.name = name;
    nameEl.textContent = name;
    document.title = `Talk to ${name}`;
    if (voice.phase === "idle") ui.render(voice);
  } catch {
    /* keep the name baked into the page */
  }
}

class Voice {
  constructor(view) {
    this.ui = view;
    this.gen = 0;
    this.phase = "idle";
    this.name = "Tuni";
    this.message = "";
    this.ws = null;
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.timer = null;
    this.early = [];
    this.ready = false;
    this.playing = [];
    this.playHead = 0;
    this.userLines = new Map();
    this.reply = null;
    this.replyText = "";
    this.responseDone = true;
  }

  async start() {
    if (this.phase !== "idle" && this.phase !== "error") return;
    const gen = ++this.gen;
    this.phase = "connecting";
    this.message = "";
    this.ready = false;
    this.early = [];
    this.userLines = new Map();
    this.reply = null;
    this.replyText = "";
    this.responseDone = true;
    this.ui.clear();
    this.ui.render(this);

    if (!window.isSecureContext) {
      this.fail("Voice needs a secure (https) page. Open the address from the QR code.");
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.WebSocket || !window.AudioWorkletNode) {
      this.fail("This browser can't do live voice. Use Chrome on Android or Safari on iPhone.");
      return;
    }

    try {
      this.ctx = new Ctx({ sampleRate: RATE });
    } catch {
      try {
        this.ctx = new Ctx();
      } catch {
        this.fail("This browser couldn't start audio. Use Chrome on Android or Safari on iPhone.");
        return;
      }
    }
    if (this.ctx.resume) this.ctx.resume().catch(() => {});

    const micPromise = navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    // Catch immediately so a fast 500 is not an unhandled rejection while the
    // mic prompt is still open. The await below still receives the error.
    let tokenError = null;
    const tokenPromise = fetchToken().then(
      (data) => data,
      (err) => {
        tokenError = err instanceof Error ? err : new Error("Voice isn't available right now.");
        return null;
      },
    );

    let stream;
    try {
      stream = await micPromise;
    } catch (err) {
      if (this.gen !== gen) return;
      this.fail(micMessage(err));
      return;
    }
    if (this.gen !== gen) {
      stopTracks(stream);
      return;
    }
    this.stream = stream;

    try {
      await this.ctx.audioWorklet.addModule("/mic-worklet.js");
      if (this.gen !== gen) return;
      const source = this.ctx.createMediaStreamSource(stream);
      this.node = new AudioWorkletNode(this.ctx, "mic-chunks");
      this.node.port.onmessage = (event) => this.onMic(event.data);
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      source.connect(this.node).connect(mute).connect(this.ctx.destination);
    } catch {
      if (this.gen !== gen) return;
      this.fail("This browser couldn't start the microphone. Try the latest Chrome or Safari.");
      return;
    }

    const data = await tokenPromise;
    if (this.gen !== gen) return;
    if (!data) {
      this.fail(cleanMessage(tokenError && tokenError.message));
      return;
    }
    if (data.name) this.name = data.name;
    this.openSocket(data, gen);
  }

  openSocket(data, gen) {
    const model = data.model || "grok-voice-latest";
    const ws = new WebSocket(
      `wss://api.x.ai/v1/realtime?model=${encodeURIComponent(model)}`,
      [`xai-client-secret.${data.token}`],
    );
    this.ws = ws;
    const seconds = clampSeconds(data.max_seconds);

    ws.onopen = () => {
      if (this.ws !== ws || this.gen !== gen) return;
      ws.send(JSON.stringify({
        type: "session.update",
        session: {
          voice: data.voice || "eve",
          instructions: data.instructions || "You are Tuni, a friendly voice assistant. Keep answers short.",
          turn_detection: { type: "server_vad" },
          audio: {
            input: {
              format: { type: "audio/pcm", rate: RATE },
              transcription: { model: "grok-transcribe" },
            },
            output: { format: { type: "audio/pcm", rate: RATE } },
          },
        },
      }));
      this.ready = true;
      for (const chunk of this.early) this.sendAudio(chunk);
      this.early = [];
      this.timer = setTimeout(() => {
        if (this.gen !== gen) return;
        this.fail("That's the end of this chat. Tap the button to start another.");
      }, seconds * 1000);
      this.setPhase("listening");
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      this.onEvent(message);
    };

    ws.onerror = () => {};
    ws.onclose = () => {
      if (this.ws !== ws) return;
      const stillConnecting = this.phase === "connecting";
      this.cleanup();
      if (stillConnecting) {
        this.phase = "error";
        this.message = "Tuni couldn't connect. Tap the button to try again.";
      } else {
        this.phase = "idle";
        this.message = "";
      }
      this.ui.render(this);
    };
  }

  onMic(buffer) {
    if (!LIVE.has(this.phase)) return;
    if (!this.ready) {
      this.early.push(buffer);
      if (this.early.length > 30) this.early.shift();
      return;
    }
    this.sendAudio(buffer);
  }

  sendAudio(buffer) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({
      type: "input_audio_buffer.append",
      audio: toBase64(buffer),
    }));
  }

  onEvent(event) {
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        this.bargeIn();
        this.setPhase("listening");
        break;
      case "input_audio_buffer.speech_stopped":
        this.setPhase("thinking");
        break;
      case "input_audio_buffer.committed":
        if (event.item_id) this.userLine(event.item_id);
        this.setPhase("thinking");
        break;
      case "conversation.item.input_audio_transcription.updated":
      case "conversation.item.input_audio_transcription.completed":
        if (event.item_id && typeof event.transcript === "string") {
          const line = this.userLine(event.item_id);
          line.textContent = event.transcript.trim() || "…";
          this.ui.scroll();
        }
        break;
      case "response.created":
        this.responseDone = false;
        this.reply = null;
        this.replyText = "";
        if (this.phase !== "speaking") this.setPhase("thinking");
        break;
      case "response.audio.delta":
      case "response.output_audio.delta":
        if (event.delta) this.play(event.delta);
        this.setPhase("speaking");
        break;
      case "response.output_audio_transcript.delta":
        if (typeof event.delta === "string" && event.delta) {
          if (!this.reply) this.reply = this.ui.line("assistant", this.name);
          this.replyText += event.delta;
          this.reply.textContent = this.replyText;
          this.ui.scroll();
        }
        break;
      case "response.output_audio_transcript.done":
        if (typeof event.transcript === "string" && event.transcript.trim()) {
          if (!this.reply) this.reply = this.ui.line("assistant", this.name);
          this.replyText = event.transcript.trim();
          this.reply.textContent = this.replyText;
          this.ui.scroll();
        }
        break;
      case "response.done":
        this.responseDone = true;
        this.reply = null;
        this.afterPlayback();
        break;
      case "error": {
        const msg = event.error && event.error.message ? String(event.error.message) : "";
        if (/expired|unauthor|invalid api key|client secret/i.test(msg)) {
          this.fail("The voice chat timed out. Tap the button to start again.");
        }
        break;
      }
      default:
        break;
    }
  }

  userLine(id) {
    let line = this.userLines.get(id);
    if (!line || !line.isConnected) {
      line = this.ui.line("user", "You");
      this.userLines.set(id, line);
    }
    return line;
  }

  play(b64) {
    const ctx = this.ctx;
    if (!ctx || ctx.state === "closed") return;
    let samples;
    try {
      samples = pcm16ToFloat(b64);
    } catch {
      return;
    }
    if (!samples.length) return;
    const rate = ctx.sampleRate || RATE;
    const played = rate === RATE ? samples : resampleLinear(samples, RATE, rate);
    let buffer;
    try {
      buffer = ctx.createBuffer(1, played.length, rate);
    } catch {
      return;
    }
    buffer.getChannelData(0).set(played);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    if (this.playHead < now + 0.02) this.playHead = now + 0.15;
    try {
      src.start(this.playHead);
    } catch {
      return;
    }
    this.playHead += buffer.duration;
    this.playing.push(src);
    src.onended = () => {
      this.playing = this.playing.filter((item) => item !== src);
      this.afterPlayback();
    };
  }

  afterPlayback() {
    if (!this.ready || !this.responseDone || this.playing.length) return;
    if (this.phase === "speaking" || this.phase === "thinking") this.setPhase("listening");
  }

  bargeIn() {
    for (const src of this.playing) {
      try { src.stop(); } catch { /* already stopped */ }
    }
    this.playing = [];
    this.playHead = 0;
  }

  setPhase(phase) {
    if (this.phase === phase || this.phase === "idle" || this.phase === "error") return;
    this.phase = phase;
    this.ui.render(this);
  }

  hangup() {
    if (this.phase === "idle") return;
    this.cleanup();
    this.phase = "idle";
    this.message = "";
    this.ui.render(this);
  }

  fail(message) {
    this.cleanup();
    this.phase = "error";
    this.message = cleanMessage(message);
    this.ui.render(this);
  }

  cleanup() {
    this.gen += 1;
    this.ready = false;
    this.early = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.bargeIn();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try { ws.close(); } catch { /* already closed */ }
    }
    if (this.node) {
      try {
        this.node.port.onmessage = null;
        this.node.disconnect();
      } catch { /* already gone */ }
    }
    this.node = null;
    if (this.stream) stopTracks(this.stream);
    this.stream = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") ctx.close().catch(() => {});
  }
}

async function fetchToken() {
  const res = await fetch("/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok || !data.token) {
    throw new Error(data.error || "Voice isn't available right now.");
  }
  return data;
}

function micMessage(err) {
  const name = err && err.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "The microphone is blocked. In the browser's site settings, allow the microphone, then tap the button again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No microphone was found. Try another phone, then tap the button again.";
  }
  if (name === "NotReadableError") {
    return "The microphone is busy in another app. Close that app, then tap the button again.";
  }
  return "The microphone couldn't start. Tap the button to try again.";
}

function cleanMessage(text) {
  const message = String(text || "Voice isn't available right now.").replace(/\s+/g, " ").trim();
  return message.slice(0, 240) || "Voice isn't available right now.";
}

function clampSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 300;
  return Math.min(3600, Math.max(30, Math.trunc(n)));
}

function stopTracks(stream) {
  stream.getTracks().forEach((track) => track.stop());
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function pcm16ToFloat(b64) {
  const binary = atob(b64);
  const len = binary.length >> 1;
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let v = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
    if (v >= 0x8000) v -= 0x10000;
    out[i] = v / 0x8000;
  }
  return out;
}

function resampleLinear(samples, fromRate, toRate) {
  const outLen = Math.max(1, Math.round(samples.length * toRate / fromRate));
  const out = new Float32Array(outLen);
  const step = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * step;
    const i0 = Math.min(Math.floor(pos), samples.length - 1);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    const frac = pos - i0;
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * frac;
  }
  return out;
}

const voice = new Voice(ui);
ui.render(voice);

let clickLock = 0;
talk.addEventListener("click", () => {
  const now = Date.now();
  if (now < clickLock) return;
  clickLock = now + 400;
  if (voice.phase === "idle" || voice.phase === "error") voice.start();
  else voice.hangup();
});

window.addEventListener("pagehide", () => voice.hangup());
loadName(voice);
