import { FpsCapOption } from './Settings';

export class GameLoop {
  private rafId = 0;
  private running = false;
  private lastTime = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  public currentFps = 60;
  public fpsCap: FpsCapOption = 0;

  constructor(private readonly onTick: (dt: number, elapsed: number) => void) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);

    const deltaMs = now - this.lastTime;
    if (this.fpsCap > 0) {
      const minMs = 1000 / this.fpsCap - 1.5;
      if (deltaMs < minMs) return;
    }

    const rawDt = deltaMs / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);

    this.fpsAccum += rawDt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    this.onTick(dt, now / 1000);
  };
}
