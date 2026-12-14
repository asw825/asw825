const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  return e;
}

export interface LineChartOptions {
  /** Oldest first. At least 2 values. */
  values: number[];
  /** Number formatter for the min/max labels (no unit; the unit goes in the caption). */
  fmt: (v: number) => string;
  /** Accessible description of the whole chart. */
  label: string;
  height: number;
  /** Labels under the first and last point (e.g. dates). */
  xLabels?: [string, string];
  /** Print the last value next to the last dot. */
  lastLabel?: boolean;
  /** Minimum spread of the y axis, so tiny changes do not look dramatic. */
  minSpan?: number;
}

const WIDTH = 280; // viewBox width: close to the real card width at 360 px, so 12 px text stays ~12 px.
const PAD_L = 34;
const PAD_R = 14;

/**
 * Thin line chart with min/max grid lines and labels, a dot on the last point.
 * Lower and upper grid lines sit at the data min and max.
 */
export function lineChart(o: LineChartOptions): SVGSVGElement {
  const { values, height } = o;
  const padT = o.lastLabel ? 22 : 12;
  const padB = o.xLabels ? 26 : 10;
  const svg = el('svg', {
    viewBox: `0 0 ${WIDTH} ${height}`,
    class: 'chart',
    role: 'img',
    'aria-label': o.label,
    preserveAspectRatio: 'xMidYMid meet',
  });
  svg.style.width = '100%';
  svg.style.height = 'auto';
  svg.style.display = 'block';

  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo;
  const flat = span < (o.minSpan ?? 1e-9);
  const plotH = height - padT - padB;
  const x = (i: number) => PAD_L + (i / (values.length - 1)) * (WIDTH - PAD_L - PAD_R);
  const y = (v: number) => (flat ? padT + plotH / 2 : padT + (1 - (v - lo) / span) * plotH);

  const grid = (v: number) => {
    const gy = y(v);
    svg.append(
      el('line', { x1: PAD_L, x2: WIDTH - PAD_R, y1: gy, y2: gy, class: 'chart-grid' }),
      el('text', { x: PAD_L - 6, y: gy + 4, 'text-anchor': 'end', class: 'chart-text' }, o.fmt(v)),
    );
  };
  if (flat) grid(values[0]);
  else {
    grid(hi);
    grid(lo);
  }

  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  svg.append(el('polyline', { points: pts, class: 'chart-line', fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  const last = values.length - 1;
  svg.append(el('circle', { cx: x(last), cy: y(values[last]), r: 4, class: 'chart-dot' }));
  if (o.lastLabel)
    svg.append(el('text', { x: x(last), y: y(values[last]) - 9, 'text-anchor': 'end', class: 'chart-text chart-last' }, o.fmt(values[last])));
  if (o.xLabels) {
    svg.append(
      el('text', { x: PAD_L, y: height - 6, 'text-anchor': 'start', class: 'chart-text' }, o.xLabels[0]),
      el('text', { x: WIDTH - PAD_R + 4, y: height - 6, 'text-anchor': 'end', class: 'chart-text' }, o.xLabels[1]),
    );
  }
  return svg;
}
