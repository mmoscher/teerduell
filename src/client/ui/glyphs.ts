/**
 * Teerduell's own block lettering: every glyph is a set of polylines on a 4 x 6 grid
 * ("xy xy;xy xy"), drawn with thick strokes. Used for logo, headlines, HUD and banners.
 */
const G: Record<string, string> = {
  A: '06 01 10 30 41 46;04 44', B: '03 33 42 41 30 00 06 36 45 44 33', C: '41 30 10 01 05 16 36 45', D: '00 06 26 44 42 20 00 01',
  E: '40 00 06 46;03 33', F: '40 00 06;03 33', G: '41 30 10 01 05 16 36 45 43 23', H: '00 06;40 46;03 43', I: '00 06',
  J: '40 45 36 16 05 04', K: '00 06;40 03 46', L: '00 06 46', M: '06 00 23 40 46', N: '06 00 46 40',
  O: '10 30 41 45 36 16 05 01 10 20', P: '06 00 30 41 42 33 03', Q: '10 30 41 45 36 16 05 01 10 20;34 46', R: '06 00 30 41 42 33 03;23 46',
  S: '41 30 10 01 02 13 33 44 45 36 16 05', T: '00 40;20 26', U: '00 05 16 36 45 40', V: '00 26 40', W: '00 16 23 36 40',
  X: '00 46;40 06', Y: '00 23 40;23 26', Z: '00 40 06 46',
  0: '10 30 41 45 36 16 05 01 10 20', 1: '02 20 26', 2: '01 10 30 41 42 06 46', 3: '00 40 23 33 44 45 36 16 05', 4: '36 30 04 44',
  5: '40 00 03 33 44 45 36 16 05', 6: '40 10 01 05 16 36 45 44 33 03', 7: '00 40 16', 8: '13 02 01 10 30 41 42 33 13 04 05 16 36 45 44 33',
  9: '06 36 45 41 30 10 01 02 13 43', '-': '03 23', '–': '03 33', '/': '06 30', '+': '13 13;03 23;12 14', '!': '00 04;06 06', '.': '06 06', ',': '06 05',
  ':': '02 02;05 05', '·': '03 03', '?': '01 10 30 41 42 24;26 26', '%': '06 40;00 01;45 46', '(': '10 01 05 16', ')': '00 11 15 06', "'": '00 01',
};
const DOTS = '09 09;39 39'; // placeholder coordinates, shifted above the letter below
type Line = [number, number][];
interface Laid { lines: Line[]; width: number }

function parse(def: string): Line[] {
  return def.split(';').map((l) => l.split(' ').map((p): [number, number] => [Number(p[0]), Number(p[1])]));
}
const cache = new Map<string, Laid>();
function glyph(ch: string): Laid {
  let g = cache.get(ch);
  if (g) return g;
  const base = ({ Ä: 'A', Ö: 'O', Ü: 'U' } as Record<string, string>)[ch];
  const def = G[base ?? ch];
  if (!def) g = { lines: [], width: 1.6 };
  else {
    const lines = parse(def);
    const width = Math.max(...lines.flat().map((p) => p[0]));
    if (base) lines.push(...parse(DOTS).map((l) => l.map(([x]): [number, number] => [x === 0 ? 1 : 3, -1.7])));
    g = { lines, width };
  }
  cache.set(ch, g);
  return g;
}

export function layout(text: string, gap = 2): Laid {
  const lines: Line[] = [];
  let x = 0;
  for (const ch of text.replace(/ß/g, 'SS').toUpperCase()) {
    const g = glyph(ch);
    for (const l of g.lines) lines.push(l.map(([a, b]) => [a + x, b]));
    x += g.width + gap;
  }
  return { lines, width: Math.max(0, x - gap) };
}

export interface LetterOptions { weight?: number; slant?: number; className?: string; fill?: string; edge?: string }
const NS = 'http://www.w3.org/2000/svg';

/** Lettering as inline SVG; sized by CSS height, coloured by `currentColor` unless `fill` is given. */
export function lettering(text: string, o: LetterOptions = {}): SVGSVGElement {
  const w = o.weight ?? 1.35, slant = o.slant ?? 0.18, pad = w / 2 + (o.edge ? 0.5 : 0.05);
  const { lines, width } = layout(text, w + 0.75);
  const top = /[ÄÖÜ]/i.test(text) ? 1.9 : 0;
  const svg = document.createElementNS(NS, 'svg');
  const lean = 6 * slant;
  svg.setAttribute('viewBox', `${-pad} ${-pad - top} ${width + 2 * pad + lean + (top + pad) * slant} ${6 + 2 * pad + top}`);
  svg.setAttribute('class', `letters ${top ? 'letters-uml ' : ''}${o.className ?? ''}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', text);
  const d = lines.map((l) => 'M' + l.map(([x, y]) => `${x} ${y}`).join('L')).join('');
  const draw = (stroke: string, sw: number) => {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d); p.setAttribute('transform', `matrix(1 0 ${-slant} 1 ${lean} 0)`); p.setAttribute('fill', 'none'); p.setAttribute('stroke', stroke);
    p.setAttribute('stroke-width', String(sw)); p.setAttribute('stroke-linecap', 'square'); p.setAttribute('stroke-linejoin', 'miter'); p.setAttribute('stroke-miterlimit', '2');
    svg.append(p);
  };
  if (o.edge) draw(o.edge, w + 0.9);
  draw(o.fill ?? 'currentColor', w);
  return svg;
}

/** The same lettering for canvas textures. Returns the width used. */
export function drawLetters(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, height: number, color: string, align: 'left' | 'center' = 'left', slant = 0.18): number {
  const u = height / 7.3;
  const { lines, width } = layout(text, 2.1);
  const total = (width + 1.3) * u;
  ctx.save();
  ctx.translate(align === 'center' ? x - total / 2 : x, y);
  ctx.scale(u, u); ctx.transform(1, 0, -slant, 1, 0.65 + 6 * slant, 0.65);
  ctx.strokeStyle = color; ctx.lineWidth = 1.3; ctx.lineCap = 'square'; ctx.lineJoin = 'miter'; ctx.miterLimit = 2;
  ctx.beginPath();
  for (const l of lines) l.forEach(([a, b], i) => { if (i) ctx.lineTo(a, b + (l.length === 2 && l[0]![0] === l[1]![0] && l[0]![1] === l[1]![1] ? 0.01 : 0)); else ctx.moveTo(a, b); });
  ctx.stroke();
  ctx.restore();
  return total;
}
