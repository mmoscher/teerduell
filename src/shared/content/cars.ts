import type { CarSpec } from '../types';

/** All vehicles are invented for Teerduell; strengths are paid for elsewhere. */
export const CARS: CarSpec[] = [
  { id: 'brummkreisel', name: 'Brummkreisel', blurb: 'Winzig, wendig und schnell beleidigt, wenn jemand überholt.', color: 0xf2c230, topSpeed: 48, acceleration: 15, grip: 0.84, handling: 3, mass: 760 },
  { id: 'feldhase', name: 'Feldhase 4', blurb: 'Kommt vom Acker und bleibt auch auf Schotter gelassen.', color: 0x5f8f3e, topSpeed: 50, acceleration: 13, grip: 0.95, handling: 2.5, mass: 1250 },
  { id: 'morgenrot', name: 'Morgenrot GT', blurb: 'Der Alleskönner: keine Schwäche, keine Ausrede.', color: 0xd9432f, topSpeed: 54, acceleration: 12.5, grip: 0.86, handling: 2.5, mass: 1150 },
  { id: 'querfalter', name: 'Querfalter', blurb: 'Fährt am liebsten seitwärts und tut überrascht.', color: 0xe0699f, topSpeed: 55, acceleration: 14, grip: 0.7, handling: 2.8, mass: 1020 },
  { id: 'kielwasser', name: 'Kielwasser', blurb: 'Klebt in langen Bögen wie frischer Teer.', color: 0x2f7fd0, topSpeed: 56, acceleration: 11, grip: 0.93, handling: 2.2, mass: 1200 },
  { id: 'rammbart', name: 'Rammbart', blurb: 'Zwei Tonnen Überzeugungskraft. Vorfahrt ergibt sich.', color: 0x6d5a4a, topSpeed: 53, acceleration: 11.5, grip: 0.88, handling: 1.9, mass: 2000 },
  { id: 'nachtschicht', name: 'Nachtschicht S', blurb: 'Leise bis zur Ampel, danach nur noch Rücklichter.', color: 0x4b3f8f, topSpeed: 59, acceleration: 12, grip: 0.79, handling: 2.2, mass: 1300 },
  { id: 'donnerkeil', name: 'Donnerkeil 8', blurb: 'Unschlagbar geradeaus. Kurven sind Verhandlungssache.', color: 0xe8e8ec, topSpeed: 62, acceleration: 10.5, grip: 0.76, handling: 1.8, mass: 1500 },
];
