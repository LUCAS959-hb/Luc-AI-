import type { GeminiVoiceName } from '../types/luc';

export interface SpeechPlaybackCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export interface SpeechSpeakOptions {
  voiceName?: GeminiVoiceName;
  speechRate?: number;
}

class TtsAudioController {
  private currentAudio: HTMLAudioElement | null = null;
  private isBrowserSpeaking = false;
  private lastText = '';
  private lastToken = '';
  private lastLanguage = 'pt';
  private lastVoiceName: GeminiVoiceName = 'Kore';
  private lastSpeechRate = 1.0;
  private activeCallbacks: SpeechPlaybackCallbacks | null = null;

  stop(): void {
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
        this.currentAudio.src = '';
      } catch {
        // Ignore cleanup errors
      }
      this.currentAudio = null;
    }

    if (this.isBrowserSpeaking && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis cancel errors
      }
      this.isBrowserSpeaking = false;
    }

    const cb = this.activeCallbacks;
    this.activeCallbacks = null;
    cb?.onEnd?.();
  }

  hasLastSpeech(): boolean {
    return this.lastText.trim().length > 0;
  }

  async replay(idToken: string): Promise<void> {
    if (!this.lastText) return;
    await this.speak(
      this.lastText,
      idToken,
      this.lastLanguage,
      this.activeCallbacks ?? undefined,
      {
        voiceName: this.lastVoiceName,
        speechRate: this.lastSpeechRate,
      }
    );
  }

  async speak(
    text: string,
    idToken: string,
    preferredLanguage = 'pt',
    callbacks?: SpeechPlaybackCallbacks,
    options?: SpeechSpeakOptions
  ): Promise<void> {
    const cleanText = text
      .replace(/```luc-image[\s\S]*?```/gi, '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#*_`>~]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1600);

    if (!cleanText) return;

    const voiceName = options?.voiceName ?? 'Kore';
    const speechRate = Math.max(0.75, Math.min(1.5, options?.speechRate ?? 1.0));

    this.stop();
    this.lastText = cleanText;
    this.lastToken = idToken;
    this.lastLanguage = preferredLanguage;
    this.lastVoiceName = voiceName;
    this.lastSpeechRate = speechRate;
    this.activeCallbacks = callbacks ?? null;

    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          text: cleanText,
          preferredLanguage,
          voiceName,
        }),
      });

      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        fallbackToBrowserTts?: boolean;
        error?: string;
      };

      if (res.ok && data.audioBase64 && !data.fallbackToBrowserTts) {
        const mime = data.mimeType || 'audio/wav';
        const audio = new Audio(`data:${mime};base64,${data.audioBase64}`);
        audio.playbackRate = speechRate;
        this.currentAudio = audio;

        audio.onended = () => {
          if (this.currentAudio === audio) {
            this.currentAudio = null;
            const cb = this.activeCallbacks;
            this.activeCallbacks = null;
            cb?.onEnd?.();
          }
        };

        audio.onerror = () => {
          if (this.currentAudio === audio) {
            this.currentAudio = null;
          }
          this.speakWithBrowser(cleanText, preferredLanguage, callbacks, speechRate);
        };

        callbacks?.onStart?.();
        await audio.play();
        return;
      }
    } catch {
      // Fall back gracefully to browser synthesis below
    }

    this.speakWithBrowser(cleanText, preferredLanguage, callbacks, speechRate);
  }

  private speakWithBrowser(
    text: string,
    preferredLanguage: string,
    callbacks?: SpeechPlaybackCallbacks,
    speechRate = 1.0
  ): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      const cb = this.activeCallbacks;
      this.activeCallbacks = null;
      cb?.onError?.('Reprodução de voz indisponível neste dispositivo.');
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const langMap: Record<string, string> = {
        pt: 'pt-PT',
        en: 'en-US',
        es: 'es-ES',
        fr: 'fr-FR',
        zh: 'zh-CN',
        de: 'de-DE',
        it: 'it-IT',
        ja: 'ja-JP',
      };
      const targetLang = langMap[preferredLanguage] ?? 'pt-PT';
      utterance.lang = targetLang;
      utterance.rate = speechRate;

      const voices = window.speechSynthesis.getVoices();
      const matchedVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith(preferredLanguage.toLowerCase())) ??
        null;
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }

      utterance.onstart = () => {
        this.isBrowserSpeaking = true;
        callbacks?.onStart?.();
      };
      utterance.onend = () => {
        this.isBrowserSpeaking = false;
        const cb = this.activeCallbacks;
        this.activeCallbacks = null;
        cb?.onEnd?.();
      };
      utterance.onerror = () => {
        this.isBrowserSpeaking = false;
        const cb = this.activeCallbacks;
        this.activeCallbacks = null;
        cb?.onEnd?.();
      };

      this.isBrowserSpeaking = true;
      callbacks?.onStart?.();
      window.speechSynthesis.speak(utterance);
    } catch {
      this.isBrowserSpeaking = false;
      const cb = this.activeCallbacks;
      this.activeCallbacks = null;
      cb?.onError?.('Não foi possível iniciar a reprodução de áudio.');
    }
  }
}

export const ttsAudio = new TtsAudioController();

export function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const sample = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export class LiveAudioPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuffer: Uint8Array<ArrayBuffer> | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private lastChunksBase64: string[] = [];
  private onPlaybackIdle: (() => void) | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      try {
        this.ctx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        this.ctx = new AudioCtx();
      }
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      this.analyser.connect(this.ctx.destination);
      this.analyserBuffer = new Uint8Array(
        new ArrayBuffer(this.analyser.frequencyBinCount)
      );
      this.nextStartTime = this.ctx.currentTime;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  async unlock(): Promise<void> {
    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
    } catch {
      // Ignore unlock failures on restricted devices
    }
  }

  setOnPlaybackIdle(cb: (() => void) | null): void {
    this.onPlaybackIdle = cb;
  }

  isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  getOutputLevel(): number {
    if (!this.analyser || !this.analyserBuffer || this.activeSources.size === 0) {
      return 0;
    }
    this.analyser.getByteTimeDomainData(this.analyserBuffer);
    let sumSq = 0;
    for (let i = 0; i < this.analyserBuffer.length; i++) {
      const centered = (this.analyserBuffer[i] - 128) / 128;
      sumSq += centered * centered;
    }
    const rms = Math.sqrt(sumSq / this.analyserBuffer.length);
    return Math.min(1, rms * 3.2);
  }

  enqueuePcmBase64(base64: string, recordForReplay = true): void {
    if (recordForReplay) {
      if (this.lastChunksBase64.length < 400) {
        this.lastChunksBase64.push(base64);
      }
    }

    const ctx = this.ensureContext();
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const sampleCount = Math.floor(bytes.length / 2);
    if (sampleCount === 0) return;

    const float32 = new Float32Array(sampleCount);
    const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
    for (let i = 0; i < sampleCount; i++) {
      float32[i] = view.getInt16(i * 2, true) / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, sampleCount, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    if (this.analyser) {
      source.connect(this.analyser);
    } else {
      source.connect(ctx.destination);
    }

    const startAt = Math.max(ctx.currentTime + 0.015, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.onPlaybackIdle?.();
      }
    };
  }

  clearRecordedTurn(): void {
    this.lastChunksBase64 = [];
  }

  hasReplayableAudio(): boolean {
    return this.lastChunksBase64.length > 0;
  }

  replayLastTurn(): void {
    if (this.lastChunksBase64.length === 0) return;
    this.interrupt();
    for (const chunk of this.lastChunksBase64) {
      this.enqueuePcmBase64(chunk, false);
    }
  }

  interrupt(): void {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // Ignore already stopped nodes
      }
    }
    this.activeSources.clear();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.nextStartTime = this.ctx.currentTime;
    }
    this.onPlaybackIdle?.();
  }

  close(): void {
    this.onPlaybackIdle = null;
    this.interrupt();
    this.lastChunksBase64 = [];
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore
      }
      this.analyser = null;
    }
    this.analyserBuffer = null;
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
