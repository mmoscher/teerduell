import type { Theme } from '../../shared/types';
import type { Floor } from './textures';

export interface ThemeLook {
  sky: [top: number, horizon: number]; fog: [near: number, far: number];
  sun: number; sunPower: number; sunDir: [number, number, number]; hemiSky: number; hemiGround: number; hemiPower: number;
  road: number; line: number; kerb: [number, number];
  verge: number; ground: [number, number]; rock: number;
  hills: number;
  barrier: 'rail' | 'block' | 'bank' | 'fence'; barrierColors: [number, number];
  water?: { color: number; level: number };
  night?: boolean;
  /** Texture of the ground beside the road. */
  floor: Floor;
  /** 0..1: how much of the road is wet. */ wet?: number;
  /** Metres by which sand, snow or grass creep onto the road. */ spill?: number;
  /** Plain concrete of block barriers. */ concrete?: number;
  weather?: 'snow' | 'dust' | 'leaves';
}

export const THEMES: Record<Theme, ThemeLook> = {
  city: {
    floor: 'slab', wet: 0.35, spill: 0.35,
    sky: [0x4f95d6, 0xd9e6ea], fog: [150, 420], sun: 0xfff0d2, sunPower: 2.7, sunDir: [0.75, 1.25, 0.2], hemiSky: 0xbfd9f2, hemiGround: 0x776f66, hemiPower: 1.5,
    road: 0x696e78, line: 0xf4f1e6, kerb: [0xe2483a, 0xf5f0e4], verge: 0xb5ada0, ground: [0xb0a99c, 0x98948c], rock: 0x8a867e, hills: 0,
    barrier: 'block', barrierColors: [0xd8d3c8, 0x3f78b8],
  },
  forest: {
    floor: 'grass', wet: 0.15,
    sky: [0x4aa0d8, 0xd8ecd8], fog: [120, 380], sun: 0xfff2c4, sunPower: 2.8, sunDir: [0.7, 1.2, 0.35], hemiSky: 0xc4e4f0, hemiGround: 0x556b35, hemiPower: 1.45,
    road: 0x6b6f6e, line: 0xf4f1e6, kerb: [0xd9472f, 0xf5f0e4], verge: 0x82a855, ground: [0x6f9c4c, 0x5a8544], rock: 0x7c7a66, hills: 9,
    barrier: 'rail', barrierColors: [0xc9ced2, 0xe8b23a], weather: 'leaves',
  },
  desert: {
    floor: 'sand', spill: 1.6,
    sky: [0x3f8fd0, 0xfbe0ae], fog: [170, 480], sun: 0xffecd0, sunPower: 3.1, sunDir: [0.9, 0.95, 0.3], hemiSky: 0xe8e6e0, hemiGround: 0xb08a66, hemiPower: 1.3,
    road: 0x7f7772, line: 0xfff3d2, kerb: [0xc8402a, 0xf7e8c8], verge: 0xe6c794, ground: [0xe0ba84, 0xcfa06c], rock: 0xb87a55, hills: 8,
    barrier: 'fence', barrierColors: [0xb8763e, 0xf0dcae], weather: 'dust',
  },
  snow: {
    floor: 'snow', wet: 0.2, spill: 1.5,
    sky: [0x6ba4d4, 0xe8f1f7], fog: [100, 340], sun: 0xfff1dc, sunPower: 2.2, sunDir: [0.85, 0.9, 0.25], hemiSky: 0xd4e6fa, hemiGround: 0x8fa6c4, hemiPower: 1.6,
    road: 0x717a87, line: 0xffe27a, kerb: [0xd8402f, 0xf4f8fc], verge: 0xe6eef6, ground: [0xeef4fa, 0xd2dfec], rock: 0x7b8795, hills: 14,
    barrier: 'bank', barrierColors: [0xf6fafd, 0xd3e2f0], weather: 'snow',
  },
  harbour: {
    floor: 'slab', wet: 0.45, spill: 0.4,
    sky: [0x3b86bd, 0xf1e2c8], fog: [160, 460], sun: 0xffe8bf, sunPower: 2.8, sunDir: [0.9, 1.05, 0.15], hemiSky: 0xcfe4f0, hemiGround: 0x6f7478, hemiPower: 1.4,
    road: 0x636972, line: 0xf6f0dc, kerb: [0xf0a020, 0x2f3238], verge: 0x9aa0a0, ground: [0x8d9392, 0x80868a], rock: 0x6d7276, hills: 0,
    barrier: 'block', barrierColors: [0xe8a62a, 0x3a3e46], water: { color: 0x2a7f9e, level: -2.4 },
  },
  mountain: {
    floor: 'grass', wet: 0.1, spill: 0.7,
    sky: [0x2f7fce, 0xd4e6f2], fog: [150, 480], sun: 0xfff4de, sunPower: 2.9, sunDir: [0.7, 1.15, 0.3], hemiSky: 0xc4def4, hemiGround: 0x6c6a4e, hemiPower: 1.4,
    road: 0x71737a, line: 0xf4f1e6, kerb: [0xd9472f, 0xf5f0e4], verge: 0x93a85a, ground: [0x7f9c4c, 0x8f8a68], rock: 0x8d8478, hills: 24,
    barrier: 'rail', barrierColors: [0xd0d4d8, 0xd9472f],
  },
  night: {
    floor: 'slab', wet: 0.75, spill: 0.35, concrete: 0x6d7196,
    sky: [0x070a1c, 0x2a1d4e], fog: [130, 400], sun: 0xb4c0f4, sunPower: 1.3, sunDir: [0.6, 1.2, 0.3], hemiSky: 0x9ea4c8, hemiGround: 0x5a566c, hemiPower: 2,
    road: 0x555971, line: 0xe9f4ff, kerb: [0xe83e8c, 0x2fd3d8], verge: 0x5c5e74, ground: [0x50536a, 0x484b62], rock: 0x34385c, hills: 0,
    barrier: 'block', barrierColors: [0x9aa2cc, 0xe83e8c], night: true,
  },
  industrial: {
    floor: 'dirt', wet: 0.3, spill: 0.9, concrete: 0xa8a196,
    sky: [0x7390a6, 0xf0c794], fog: [120, 380], sun: 0xffe0b8, sunPower: 3, sunDir: [0.95, 0.9, 0.1], hemiSky: 0xd8d4d0, hemiGround: 0x6a5a4a, hemiPower: 1.35,
    road: 0x636163, line: 0xf3d560, kerb: [0xf0b323, 0x2e2d2f], verge: 0xa89a86, ground: [0xa39580, 0x8f8a6a], rock: 0x6f665c, hills: 0,
    barrier: 'block', barrierColors: [0xb9b2a6, 0xd0642a],
  },
  coast: {
    floor: 'sand', spill: 1.3,
    sky: [0x1f8fd8, 0xd6f0f0], fog: [170, 480], sun: 0xfff3cf, sunPower: 3, sunDir: [0.75, 1.2, 0.25], hemiSky: 0xcfeef8, hemiGround: 0xb39a62, hemiPower: 1.45,
    road: 0x71737a, line: 0xfffaf0, kerb: [0x2391c4, 0xfaf6ea], verge: 0xe9d296, ground: [0xe6cd8e, 0x86b257], rock: 0xb39d7a, hills: 7,
    barrier: 'fence', barrierColors: [0xfaf6ea, 0x2391c4], water: { color: 0x1fa3b8, level: -2.6 },
  },
};
