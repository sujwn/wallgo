/** Short wooden sounds, made on the spot so there are no audio files to load. */
let context: AudioContext | null = null;

/** Browsers only allow sound after a tap or key press. */
function audio(): AudioContext | null {
  if (!context) {
    if (!navigator.userActivation?.hasBeenActive) return null;
    context = new AudioContext();
  }
  if (context.state === 'suspended') void context.resume();
  return context;
}

interface Knock {
  /** Pitch of the body of the sound, sliding down from the first to the second. */
  readonly pitch: readonly [number, number];
  readonly length: number;
  readonly volume: number;
  /** Centre of the short burst of noise at the moment of contact. */
  readonly contact: number;
}

let enabled = true;
export const setSound = (on: boolean): void => void (enabled = on);

function knock({ pitch: [from, to], length, volume, contact }: Knock): void {
  const ctx = enabled ? audio() : null;
  if (!ctx) return;
  const now = ctx.currentTime;

  const body = new OscillatorNode(ctx, { type: 'sine', frequency: from });
  body.frequency.exponentialRampToValueAtTime(to, now + length);
  const bodyGain = new GainNode(ctx, { gain: volume });
  bodyGain.gain.exponentialRampToValueAtTime(0.001, now + length);
  body.connect(bodyGain).connect(ctx.destination);
  body.start(now);
  body.stop(now + length);

  const noise = new AudioBuffer({ length: Math.ceil(ctx.sampleRate * 0.03), sampleRate: ctx.sampleRate });
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
  const burst = new AudioBufferSourceNode(ctx, { buffer: noise });
  burst
    .connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: contact, Q: 0.9 }))
    .connect(new GainNode(ctx, { gain: volume }))
    .connect(ctx.destination);
  burst.start(now);
}

/** A wall slamming into its groove. */
export const playWall = (): void => knock({ pitch: [170, 55], length: 0.16, volume: 0.6, contact: 1300 });

/** A wall pulled out of its groove. */
export const playBreak = (): void => knock({ pitch: [240, 420], length: 0.12, volume: 0.35, contact: 2200 });

/** A stone set down on wood. */
export const playStone = (): void => knock({ pitch: [620, 330], length: 0.05, volume: 0.25, contact: 3200 });
