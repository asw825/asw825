import { theme } from '../ui/theme';

type Kind = 'burst' | 'cross' | 'ring';
interface Effect {
  kind: Kind;
  x: number;
  y: number;
  t0: number;
  dur: number;
  size: number;
  color: string;
}

/** Short-lived hit / miss marks. All animations last under 250 ms. */
export class Effects {
  private list: Effect[] = [];

  /** Lime ring plus short ticks where a target was hit. */
  burst(x: number, y: number, t: number, size: number): void {
    this.list.push({ kind: 'burst', x, y, t0: t, dur: 240, size, color: theme.go });
  }

  /** Red X where a tap missed. */
  cross(x: number, y: number, t: number, size = 14): void {
    this.list.push({ kind: 'cross', x, y, t0: t, dur: 240, size, color: theme.stop });
  }

  /** Plain expanding ring (e.g. a target that expired). */
  ring(x: number, y: number, t: number, size: number, color: string): void {
    this.list.push({ kind: 'ring', x, y, t0: t, dur: 240, size, color });
  }

  render(ctx: CanvasRenderingContext2D, now: number): void {
    this.list = this.list.filter((e) => now - e.t0 < e.dur);
    for (const e of this.list) {
      const p = Math.min(1, Math.max(0, (now - e.t0) / e.dur));
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = e.color;
      ctx.lineCap = 'round';
      if (e.kind === 'cross') {
        const s = e.size * (0.8 + 0.4 * p);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(e.x - s, e.y - s);
        ctx.lineTo(e.x + s, e.y + s);
        ctx.moveTo(e.x + s, e.y - s);
        ctx.lineTo(e.x - s, e.y + s);
        ctx.stroke();
      } else {
        const r = e.size * (1 + 0.9 * p);
        ctx.lineWidth = 4 * (1 - p) + 1.5;
        ctx.beginPath();
        ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
        ctx.stroke();
        if (e.kind === 'burst') {
          ctx.lineWidth = 3;
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + 0.3;
            const r0 = e.size * (1.1 + 0.9 * p);
            const r1 = r0 + 8 + 6 * (1 - p);
            ctx.beginPath();
            ctx.moveTo(e.x + Math.cos(a) * r0, e.y + Math.sin(a) * r0);
            ctx.lineTo(e.x + Math.cos(a) * r1, e.y + Math.sin(a) * r1);
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
  }
}

/** Hit radius that stays thumb-friendly even for small drawn targets. */
export const hitRadius = (drawn: number): number => Math.max(drawn * 1.25, 28);
