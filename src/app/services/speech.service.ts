import { Injectable, NgZone } from '@angular/core';
import { AiService } from './ai.service';

/** Why listening ended: the user stopped it, a long pause, no mic access, the mic failed, or writing it down failed. */
export type SpeechEnd = 'stopped' | 'silence' | 'denied' | 'error' | 'failed';

export interface SpeechHandlers {
  /** Everything said so far (it may be rewritten as more is heard). */
  text(text: string): void;
  /** Voice level, 0–1, about 20 times a second (called outside Angular). */
  level?(v: number): void;
  end(reason: SpeechEnd): void;
}

const TICK_MS = 50;
/** A pause this long writes down what's been said so far, so words show up as you go. */
const PAUSE_MS = 700;
/** Silence this long after speaking finishes on its own. */
const END_AFTER_MS = 4000;
/** No speech at all for this long gives up. */
const NO_SPEECH_MS = 7000;
const MAX_MS = 90_000;
const ASKED_KEY = 'mt_mic_explained';
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

interface Session {
  h: SpeechHandlers;
  /** Text there before this recording ("Say more" adds to it). */
  base: string;
  stream?: MediaStream;
  rec?: MediaRecorder;
  ctx?: AudioContext;
  timer?: ReturnType<typeof setInterval>;
  mime: string;
  chunks: Blob[];
  started: number;
  /** Whether the level meter works (if not: no auto-finish, and it's all written down on Done). */
  vad: boolean;
  floor: number;
  voiced: number;
  spoke: boolean;
  lastVoice: number;
  /** Chunks up to here hold speech; `doneUpto` of them are written down. */
  needUpto: number;
  doneUpto: number;
  heard: string;
  pump?: Promise<boolean> | null;
  ending?: boolean;
}

/**
 * Records what you say and has it written down by OpenAI's transcription
 * (much better at food names like "dosa" or "pesarattu" than the phone's own
 * recogniser, in English, Telugu, Hindi or a mix). Words show up after each
 * short pause; a longer pause, or Done, finishes.
 */
@Injectable({ providedIn: 'root' })
export class SpeechService {
  private s: Session | null = null;

  constructor(private zone: NgZone, private ai: AiService) {}

  get listening(): boolean {
    return !!this.s;
  }

  async available(): Promise<boolean> {
    return !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  }

  /** 'prompt' means we haven't explained the mic yet: explain first, then call requestPermission(). */
  async permission(): Promise<'granted' | 'denied' | 'prompt'> {
    try {
      const st = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (st.state === 'granted') return 'granted';
      if (st.state === 'denied') return 'denied';
    } catch {
      // Not every WebView answers; getUserMedia asks anyway.
    }
    return localStorage.getItem(ASKED_KEY) ? 'granted' : 'prompt';
  }

  /** The system asks when recording starts; this only remembers that we explained why. */
  async requestPermission(): Promise<boolean> {
    localStorage.setItem(ASKED_KEY, '1');
    return true;
  }

  /** Start recording; `soFar` is text already there (talking again adds to it). */
  async start(handlers: SpeechHandlers, soFar = ''): Promise<void> {
    this.cancel();
    const s: Session = {
      h: handlers, base: soFar.trim(), mime: '', chunks: [], started: Date.now(), vad: false,
      floor: 0, voiced: 0, spoke: false, lastVoice: 0, needUpto: 0, doneUpto: 0, heard: '',
    };
    this.s = s;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e: any) {
      const name = e?.name || '';
      return this.finish(s, name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error');
    }
    if (this.s !== s) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    s.stream = stream;
    try {
      const mime = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
      s.mime = rec.mimeType || mime || 'audio/webm';
      rec.ondataavailable = (e) => { if (e.data?.size) s.chunks.push(e.data); };
      rec.start(250);
      s.rec = rec;
    } catch {
      return this.finish(s, 'error');
    }
    s.started = Date.now();
    await this.meter(s);
  }

  /** Finish now: write down the rest, then end('stopped'). */
  async stop(): Promise<void> {
    if (this.s) await this.end(this.s, 'stopped');
  }

  /** Stop without reporting anything. */
  cancel(): void {
    const s = this.s;
    this.s = null;
    if (s) this.release(s);
  }

  // ───────────── Level meter and pauses ─────────────

  private async meter(s: Session): Promise<void> {
    let an: AnalyserNode | null = null;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new Ctx();
      s.ctx = ctx;
      if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
      an = ctx.createAnalyser();
      an.fftSize = 1024;
      ctx.createMediaStreamSource(s.stream!).connect(an);
      s.vad = ctx.state === 'running';
    } catch {
      s.vad = false;
    }
    if (this.s !== s) return;
    const buf = new Float32Array(an?.fftSize || 1024);
    this.zone.runOutsideAngular(() => {
      s.timer = setInterval(() => this.tick(s, an, buf), TICK_MS);
    });
  }

  private tick(s: Session, an: AnalyserNode | null, buf: Float32Array<ArrayBuffer>): void {
    if (this.s !== s || s.ending) return;
    const now = Date.now();
    if (now - s.started > MAX_MS) return void this.end(s, 'stopped');
    if (!s.vad || !an) {
      // No meter: treat it all as speech and write it down on Done.
      s.spoke = true;
      s.needUpto = s.chunks.length + 1;
      return;
    }
    an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    // Background noise: follows quiet moments at once and louder ones slowly.
    s.floor = Math.max(0.002, !s.floor || rms < s.floor ? rms : s.floor * 1.003);
    const voice = rms > Math.max(0.012, s.floor * 3);
    s.h.level?.(Math.min(1, Math.sqrt(Math.max(0, rms - s.floor)) * 3.2));

    if (voice) {
      s.voiced++;
      if (s.voiced >= 3) {
        s.spoke = true;
        s.lastVoice = now;
        // The chunk being recorded now holds speech.
        s.needUpto = s.chunks.length + 1;
      }
      return;
    }
    s.voiced = 0;
    if (!s.spoke) {
      if (now - s.started > NO_SPEECH_MS) this.finish(s, 'silence');
      return;
    }
    const quiet = now - s.lastVoice;
    if (quiet > END_AFTER_MS) return void this.end(s, 'silence');
    if (quiet > PAUSE_MS && !s.pump && s.doneUpto < s.needUpto && s.chunks.length >= s.needUpto) {
      void this.writeDown(s);
    }
  }

  // ───────────── Writing it down ─────────────

  /** Transcribe the whole recording until the speech so far is covered (one request at a time). */
  private writeDown(s: Session): Promise<boolean> {
    if (s.pump) return s.pump;
    const job = (async () => {
      // While they're still talking, wait for the next pause (the meter starts it again) rather than send every second.
      while (this.s === s && s.doneUpto < Math.min(s.needUpto, s.chunks.length) && (s.ending || Date.now() - s.lastVoice > PAUSE_MS)) {
        const upto = s.chunks.length;
        try {
          const text = await this.ai.transcribe(new Blob(s.chunks.slice(0, upto), { type: s.mime }), s.mime);
          if (this.s !== s) return false;
          s.doneUpto = upto;
          if (text.trim()) {
            s.heard = text.trim();
            this.emit(s);
          }
        } catch {
          return false;
        }
      }
      return this.s === s;
    })();
    s.pump = job;
    job.finally(() => { if (s.pump === job) s.pump = null; });
    return job;
  }

  private async end(s: Session, reason: SpeechEnd): Promise<void> {
    if (s.ending || this.s !== s) return;
    s.ending = true;
    if (s.timer) clearInterval(s.timer);
    await this.stopRecorder(s);
    this.release(s);
    let ok = true;
    if (s.spoke) {
      s.needUpto = s.chunks.length;
      ok = await this.writeDown(s);
      // One more go if the connection blipped.
      if (!ok && this.s === s) ok = await this.writeDown(s);
    }
    this.finish(s, ok || s.heard ? reason : 'failed');
  }

  /** Stop the recorder and wait for its last chunk. */
  private stopRecorder(s: Session): Promise<void> {
    const rec = s.rec;
    if (!rec || rec.state === 'inactive') return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(resolve, 1500);
      rec.onstop = () => { clearTimeout(t); resolve(); };
      try {
        rec.stop();
      } catch {
        clearTimeout(t);
        resolve();
      }
    });
  }

  private release(s: Session): void {
    if (s.timer) clearInterval(s.timer);
    try {
      if (s.rec && s.rec.state !== 'inactive') s.rec.stop();
    } catch { /* already stopped */ }
    s.stream?.getTracks().forEach((t) => t.stop());
    s.ctx?.close().catch(() => undefined);
    s.ctx = undefined;
  }

  private emit(s: Session): void {
    const text = `${s.base} ${s.heard}`.trim();
    this.zone.run(() => s.h.text(text));
  }

  private finish(s: Session, reason: SpeechEnd): void {
    if (this.s !== s) return;
    this.s = null;
    this.release(s);
    this.zone.run(() => s.h.end(reason));
  }
}
