import * as THREE from 'three';
import { smooth, type Field } from './field';
import { groundTexture } from './textures';

/** Height-field ground plus optional water. */
export function buildTerrain(field: Field, coarse: boolean): THREE.Group {
  const look = field.look, group = new THREE.Group();
  const M = 150, step = coarse ? 6 : 5;
  const nx = Math.ceil((field.maxX - field.minX + 2 * M) / step), ny = Math.ceil((field.maxY - field.minY + 2 * M) / step), row = nx + 1;
  const count = row * (ny + 1);
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), uv = new Float32Array(count * 2), H = new Float32Array(count);
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
    const x = field.minX - M + i * step, y = field.minY - M + j * step;
    H[k] = field.height(x, y);
    pos.set([x, H[k]!, -y], k * 3); uv.set([x / 24, y / 24], k * 2);
  }
  const a = new THREE.Color(look.ground[0]), b = new THREE.Color(look.ground[1]), rock = new THREE.Color(look.rock), c = new THREE.Color();
  const snow = new THREE.Color(0xf3f7fb), sand = new THREE.Color(0xe9d59a);
  const top = Math.max(...field.geom.samples.map((s) => s.h));
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
    const x = pos[k * 3]!, y = -pos[k * 3 + 2]!, h = H[k]!;
    const edge = i === 0 || i === nx || j === 0 || j === ny;
    const slope = edge ? 0 : Math.hypot(H[k + 1]! - H[k - 1]!, H[k + row]! - H[k - row]!) / (2 * step);
    c.copy(a).lerp(b, smooth(0.35, 0.75, field.noise(x * 2.1, y * 2.1)));
    if (look.water && look.hills) c.lerp(sand, 1 - smooth(-0.8, 1.6, h));
    c.lerp(rock, smooth(0.38, 0.85, slope));
    if (look.hills > 20) c.lerp(snow, smooth(top * 0.62 + 6, top * 0.62 + 16, h) * (1 - smooth(0.7, 1.1, slope)));
    const shade = 0.94 + 0.12 * field.noise(x * 7, y * 7);
    col.set([c.r * shade, c.g * shade, c.b * shade], k * 3);
  }
  const idx: number[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = j * row + i, q = p + 1, r = p + row, s = r + 1;
    if ((i + j) % 2) idx.push(p, q, r, q, s, r); else idx.push(p, q, s, p, s, r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, map: groundTexture() }));
  mesh.receiveShadow = true; group.add(mesh);

  // Beyond the modelled area
  let low = Infinity; for (const h of H) low = Math.min(low, h);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), look.water
    ? new THREE.MeshPhongMaterial({ color: look.water.color, specular: 0x88bbcc, shininess: 70, transparent: true, opacity: 0.86 })
    : new THREE.MeshLambertMaterial({ color: a.clone().lerp(b, 0.5) }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(field.cx, look.water ? look.water.level : low - 0.6, -field.cy);
  group.add(floor);
  return group;
}
