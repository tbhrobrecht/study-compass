export interface MatchingTime {
  elapsedMs: number;
  interrupted: boolean;
}

export class MatchingClock {
  private started: number | null = null;

  constructor(private time: MatchingTime) {}

  resume(now: number) {
    this.started ??= now;
  }

  pause(now: number) {
    if (this.started === null) return;
    this.time = { elapsedMs: this.read(now).elapsedMs, interrupted: true };
    this.started = null;
  }

  read(now: number): MatchingTime {
    return { ...this.time, elapsedMs: this.time.elapsedMs + (this.started === null ? 0 : Math.max(0, Math.floor(now - this.started))) };
  }
}

export function formatMatchingTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${Math.floor(ms / 100) % 10}`;
}
