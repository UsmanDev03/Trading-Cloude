/* Beep via Web Audio. Browsers only allow audio after a user gesture, so call unlock()
   from a click/keypress handler; play() silently returns false until then. */
type Ctx = {
  state: string;
  currentTime: number;
  destination: unknown;
  resume(): Promise<void>;
  createOscillator(): { type: string; frequency: { setValueAtTime(v: number, t: number): void }; connect(n: unknown): void; start(t: number): void; stop(t: number): void };
  createGain(): { gain: { setValueAtTime(v: number, t: number): void; exponentialRampToValueAtTime(v: number, t: number): void }; connect(n: unknown): void };
};

export type BeepKind = "long" | "short" | "test";
const TONES: Record<BeepKind, number[]> = {
  long: [660, 880], // rising
  short: [880, 660], // falling
  test: [770, 770],
};

function defaultFactory(): Ctx | null {
  const g = globalThis as unknown as { AudioContext?: new () => Ctx; webkitAudioContext?: new () => Ctx };
  const C = g.AudioContext ?? g.webkitAudioContext;
  return C ? new C() : null;
}

export class BeepPlayer {
  private ctx: Ctx | null = null;
  constructor(private factory: () => Ctx | null = defaultFactory) {}

  get ready(): boolean {
    return this.ctx?.state === "running";
  }

  /** Must run inside a user gesture. */
  unlock(): boolean {
    try {
      if (!this.ctx) this.ctx = this.factory();
      if (this.ctx && this.ctx.state !== "running") void this.ctx.resume().catch(() => undefined);
    } catch {
      this.ctx = null;
    }
    return this.ready;
  }

  play(kind: BeepKind): boolean {
    const c = this.ctx;
    if (!c || c.state !== "running") return false;
    const t0 = c.currentTime + 0.02;
    TONES[kind].forEach((f, k) => {
      const t = t0 + k * 0.18;
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      o.connect(g);
      g.connect(c.destination);
      o.start(t);
      o.stop(t + 0.16);
    });
    return true;
  }
}
