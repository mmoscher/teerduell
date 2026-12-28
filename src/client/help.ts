/** Explains gear, crates, parts, damage and money. */
import { GEAR, PARTS } from '../shared/content/garage';
import { GEAR_SLOTS, ITEM_KINDS, PART_IDS, type GearSlot } from '../shared/types';
import { FIRE_KEYS } from './input';
import { frame, type Screen } from './screens';
import { h } from './ui/dom';
import { icon, type IconName } from './ui/icons';

const entry = (i: IconName, name: string, text: string) => h('li', {}, icon(i), h('p', {}, h('strong', {}, name), ` ${text}`));
const panel = (title: string, ...body: Node[]) => h('div', { class: 'panel' }, h('h2', {}, title), ...body);
const SLOTS: Record<GearSlot, string> = { front: 'Front', rear: 'Heck', special: 'Spezial' };

export function helpScreen(back: () => void): Screen {
  const s = frame('help', 'Hilfe', back, [
    panel('Ausrüstung', h('p', { class: 'hint' }, 'Dein Auto trägt je ein Gerät vorn, hinten und als Spezial. Jedes Auto hat ab Werk andere Geräte, die Garage tauscht sie. Die Munition ist knapp: Kisten füllen nach, im nächsten Rennen ist alles wieder voll. Eingesetzt werden kann alles ab drei Sekunden nach dem Start.'),
      ...GEAR_SLOTS.flatMap((slot) => [h('h3', {}, SLOTS[slot], h('kbd', {}, FIRE_KEYS[slot])), h('ul', { class: 'help-list' }, ...ITEM_KINDS.filter((k) => GEAR[k].slot === slot).map((k) => entry(k, GEAR[k].name, GEAR[k].blurb)))])),
    h('div', { class: 'help-col' },
      panel('Werkzeugkisten', h('ul', { class: 'help-list' }, entry('crate', 'Einsammeln', `Eine Kiste gibt dir ein Gerät zum einmaligen Einsatz, das dein Auto nicht schon trägt, und etwas Munition. Auslösen mit der Taste Item oder ${FIRE_KEYS.item}. Wer hinten liegt, findet öfter Abschleppseil, Blitzer und Reserverad.`))),
      panel('Schaden', h('ul', { class: 'help-list' }, entry('wreck', 'Stufen', 'Je besser und stärker ein Treffer, desto mehr Schaden: erst Beulen, dann Rauch, dann Flammen. Ein beschädigtes Auto ist langsamer.'),
        entry('service', 'Zerstört', 'Bei vollem Balken ist das Auto ein Wrack. Nach zwei Sekunden geht es repariert an derselben Stelle weiter, kurz geschützt, bis du selbst angreifst.'),
        entry('drift', 'Ausweichen', 'Ein scharfer Drift oder ein Sprung lässt das Reserverad ins Leere rollen.'))),
      panel('Teile', h('p', { class: 'hint' }, 'In der Garage lässt sich jedes Auto in vier Stufen ausbauen.'), h('ul', { class: 'help-list' }, ...PART_IDS.map((p) => entry(p, PARTS[p].name, PARTS[p].blurb)))),
      panel('Kronkorken', h('ul', { class: 'help-list' }, entry('cap', 'Verdienen', 'Jedes Rennen bringt Kronkorken: mehr für gute Plätze, schwere Strecken, Treffer und zerstörte Gegner. Ausgeben kannst du sie in der Garage.'))),
    ),
  ], [], 'help');
  return s;
}
