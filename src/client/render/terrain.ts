import * as THREE from 'three';
import { cells, finish } from './builder';
import { smooth, type Field } from './field';
import { solidMaterial } from './materials';
import { groundTexture, waveTexture } from './textures';

/** Heights of the drawn ground, read from its grid; much cheaper than asking the field. */
export interface Ground { height(x: number, y: number): number; normal(x: number, y: number, out: THREE.Vector3): THREE.Vector3 }

/** Height-field ground plus optional water. */
export function buildTerrain(field: Field, coarse: boolean, rich: boolean): { group: THREE.Group; ground: Ground } {
  const look = field.look, group = new THREE.Group();
  const M = 150, step = coarse ? 6 : 5, x0 = field.minX - M, y0 = field.minY - M;
  const nx = Math.ceil((field.maxX - field.minX + 2 * M) / step), ny = Math.ceil((field.maxY - field.minY + 2 * M) / step), row = nx + 1;
  const count = row * (ny + 1);
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 4), uv = new Float32Array(count * 2), H = new Float32Array(count);
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
    const x = x0 + i * step, y = y0 + j * step, h = H[k] = field.height(x, y);
    pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -y; uv[k * 2] = x / 12; uv[k * 2 + 1] = y / 12;
  }
  const a = new THREE.Color(look.ground[0]), b = new THREE.Color(look.ground[1]), rock = new THREE.Color(look.rock), c = new THREE.Color();
  const snow = new THREE.Color(0xf3f7fb), sand = new THREE.Color(0xe9d59a), damp = new THREE.Color(0x8f7c52);
  const top = Math.max(...field.geom.samples.map((s) => s.h));
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
    const x = pos[k * 3]!, y = -pos[k * 3 + 2]!, h = H[k]!;
    const edge = i === 0 || i === nx || j === 0 || j === ny;
    const slope = edge ? 0 : Math.hypot(H[k + 1]! - H[k - 1]!, H[k + row]! - H[k - row]!) / (2 * step);
    c.copy(a).lerp(b, smooth(0.35, 0.75, field.noise(x * 2.1, y * 2.1)));
    if (look.water && look.hills) { c.lerp(sand, 1 - smooth(-0.8, 1.6, h)); c.lerp(damp, 0.6 * (1 - smooth(-2.6, -1.5, h))); }
    c.lerp(rock, smooth(0.38, 0.85, slope));
    if (look.hills > 20) c.lerp(snow, smooth(top * 0.62 + 6, top * 0.62 + 16, h) * (1 - smooth(0.7, 1.1, slope)));
    // Hollows are a little darker than ridges.
    const bowl = edge ? 0 : Math.max(-0.12, Math.min(0.12, (H[k]! * 4 - H[k + 1]! - H[k - 1]! - H[k + row]! - H[k - row]!) * 0.06));
    const shade = 0.92 + 0.16 * field.noise(x * 7, y * 7) + bowl;
    col[k * 4] = c.r * shade; col[k * 4 + 1] = c.g * shade; col[k * 4 + 2] = c.b * shade; col[k * 4 + 3] = finish(0.96);
  }
  const idx: number[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = j * row + i, q = p + 1, r = p + row, s = r + 1;
    if ((i + j) % 2) idx.push(p, q, r, q, s, r); else idx.push(p, q, s, p, s, r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  group.add(...cells(g, solidMaterial(rich, { map: groundTexture(look.floor), mottle: 12 }), 130, (m) => { m.receiveShadow = true; }));

  // Beyond the modelled area
  let low = Infinity; for (const h of H) low = Math.min(low, h);
  let floor: THREE.Mesh;
  if (look.water) {
    const waves = waveTexture().clone(); waves.repeat.set(150, 150); waves.userData.speed = [0.035, 0.022]; group.userData.scroll = [waves];
    floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshStandardMaterial({ color: look.water.color, roughness: 0.16, metalness: 0, normalMap: waves, normalScale: new THREE.Vector2(0.32, 0.32), transparent: true, opacity: 0.88 }));
  } else floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshLambertMaterial({ color: a.clone().lerp(b, 0.5).multiplyScalar(0.8) }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(field.cx, look.water ? look.water.level : low - 0.6, -field.cy);
  floor.renderOrder = look.water ? 1 : 0; floor.receiveShadow = !!look.water;
  group.add(floor);

  const cell = (x: number, y: number) => { const u = Math.min(nx - 0.001, Math.max(0, (x - x0) / step)), v = Math.min(ny - 0.001, Math.max(0, (y - y0) / step)), i = Math.floor(u), j = Math.floor(v); return [j * row + i, u - i, v - j] as const; };
  const ground: Ground = {
    height(x, y) { const [k, u, v] = cell(x, y); return (H[k]! * (1 - u) + H[k + 1]! * u) * (1 - v) + (H[k + row]! * (1 - u) + H[k + row + 1]! * u) * v; },
    normal(x, y, out) { const [k] = cell(x, y); return out.set((H[k]! - H[k + 1]!) / step, 1, -(H[k]! - H[k + row]!) / step).normalize(); },
  };
  return { group, ground };
}
