interface Tween {
  readonly start: number;
  readonly duration: number;
  readonly update: (progress: number) => void;
  readonly done: () => void;
}

/** Runs short animations. Each is tied to an object, and a new one for that object finishes the old. */
export class Animator {
  private readonly tweens = new Map<object, Tween>();
  private readonly wake: () => void;

  /** `wake` is called when there is something new to draw. */
  constructor(wake: () => void) {
    this.wake = wake;
  }

  get busy(): boolean {
    return this.tweens.size > 0;
  }

  play(target: object, duration: number, update: (progress: number) => void, options: { delay?: number; done?: () => void } = {}): void {
    this.finish(target);
    const { delay = 0, done = () => {} } = options;
    if (duration + delay <= 0) {
      update(1);
      done();
    } else {
      update(0);
      this.tweens.set(target, { start: performance.now() + delay, duration, update, done });
    }
    this.wake();
  }

  finish(target: object): void {
    const tween = this.tweens.get(target);
    if (!tween) return;
    this.tweens.delete(target);
    tween.update(1);
    tween.done();
  }

  /** Drops an animation without running it to its end. */
  forget(target: object): void {
    this.tweens.delete(target);
  }

  step(now: number): void {
    for (const [target, tween] of [...this.tweens]) {
      const progress = tween.duration > 0 ? (now - tween.start) / tween.duration : now >= tween.start ? 1 : -1;
      if (progress >= 1) this.finish(target);
      else if (progress >= 0) tween.update(progress);
    }
  }
}
