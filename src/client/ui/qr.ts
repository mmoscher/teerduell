/** Small QR encoder: byte mode, error level L, versions 1 to 6 (up to 134 bytes). */
const DATA = [19, 34, 55, 80, 108, 136], EC = [7, 10, 15, 20, 26, 18], BLOCKS = [1, 1, 1, 1, 1, 2];

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x & 128 ? (x << 1) ^ 0x11d : x << 1; }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

function errorCodes(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((g, k) => { next[k]! ^= g; next[k + 1]! ^= mul(g, EXP[i]!); });
    gen = next;
  }
  const rem = [...data, ...new Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rem[i]!; if (f) gen.forEach((g, k) => { rem[i + k]! ^= mul(g, f); }); }
  return rem.slice(data.length);
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Rows of dark (true) and light modules without quiet zone, or null when the text is too long. */
export function qrMatrix(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)];
  const v = DATA.findIndex((d) => bytes.length <= d - 2);
  if (v < 0) return null;
  // Data bits: mode, length, payload, terminator, padding
  const bits: number[] = [];
  const push = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(4, 4); push(bytes.length, 8); bytes.forEach((b) => push(b, 8)); push(0, 4);
  while (bits.length % 8) bits.push(0);
  const words: number[] = [];
  for (let i = 0; i < bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
  words.length = Math.min(words.length, DATA[v]!);
  for (let pad = 0xec; words.length < DATA[v]!; pad ^= 0xec ^ 0x11) words.push(pad);
  const nb = BLOCKS[v]!, size = DATA[v]! / nb;
  const blocks = Array.from({ length: nb }, (_, i) => words.slice(i * size, (i + 1) * size)), ecs = blocks.map((b) => errorCodes(b, EC[v]!));
  const stream: number[] = [];
  for (let i = 0; i < size; i++) for (const b of blocks) stream.push(b[i]!);
  for (let i = 0; i < EC[v]!; i++) for (const b of ecs) stream.push(b[i]!);

  const n = 21 + v * 4;
  const m = Array.from({ length: n }, () => new Array<boolean>(n).fill(false)), fixed = m.map((r) => [...r]);
  const set = (r: number, c: number, d: boolean) => { if (r >= 0 && c >= 0 && r < n && c < n) { m[r]![c] = d; fixed[r]![c] = true; } };
  for (const [R, C] of [[3, 3], [3, n - 4], [n - 4, 3]] as const) for (let r = -4; r <= 4; r++) for (let c = -4; c <= 4; c++) { const d = Math.max(Math.abs(r), Math.abs(c)); set(R + r, C + c, d !== 2 && d !== 4); }
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  if (v > 0) for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  const format = (mask: number) => {
    const data = (1 << 3) | mask; let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const f = ((data << 10) | rem) ^ 0x5412, bit = (i: number) => ((f >> i) & 1) === 1;
    for (let i = 0; i < 6; i++) set(i, 8, bit(i));
    set(7, 8, bit(6)); set(8, 8, bit(7)); set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(i));
    set(n - 8, 8, true);
  };
  format(0);
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
      const c = right - j, r = ((right + 1) & 2) === 0 ? n - 1 - i : i;
      if (!fixed[r]![c]) { m[r]![c] = k < stream.length * 8 && ((stream[k >> 3]! >> (7 - (k & 7))) & 1) === 1; k++; }
    }
  }
  // Choose the mask with the lowest penalty.
  let best: boolean[][] | null = null, low = Infinity;
  MASKS.forEach((mask, i) => {
    format(i);
    const t = m.map((row, r) => row.map((d, c) => (fixed[r]![c] ? d : d !== mask(r, c))));
    const p = penalty(t);
    if (p < low) { low = p; best = t; }
  });
  return best;
}

function penalty(t: boolean[][]): number {
  const n = t.length; let p = 0, dark = 0;
  const lines = [...t, ...t.map((_, c) => t.map((r) => r[c]!))];
  for (const l of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) { if (i < n && l[i] === l[i - 1]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
    const s = l.map((d) => (d ? 1 : 0)).join('');
    for (const pat of ['10111010000', '00001011101']) for (let i = s.indexOf(pat); i >= 0; i = s.indexOf(pat, i + 1)) p += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (t[r]![c]) dark++;
    if (r && c && t[r]![c] === t[r - 1]![c] && t[r]![c] === t[r]![c - 1] && t[r]![c] === t[r - 1]![c - 1]) p += 3;
  }
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

export function qrSvg(text: string): SVGSVGElement | null {
  const m = qrMatrix(text); if (!m) return null;
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', `-3 -3 ${m.length + 6} ${m.length + 6}`); svg.setAttribute('class', 'qr'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR-Code mit dem Link zum Raum');
  svg.setAttribute('shape-rendering', 'crispEdges');
  p.setAttribute('d', m.flatMap((row, r) => row.map((d, c) => (d ? `M${c} ${r}h1v1h-1z` : ''))).join('')); p.setAttribute('fill', '#12141a');
  svg.append(p); return svg;
}
