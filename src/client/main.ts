import './style.css';
import { App } from './app';
import { h } from './ui/dom';

const root = document.getElementById('app')!;
try {
  root.replaceChildren();
  new App(root);
} catch (e) {
  console.error(e);
  root.replaceChildren(h('p', { class: 'boot' }, 'Teerduell konnte nicht starten. Der Browser braucht WebGL 2. Bitte aktualisiere ihn oder aktiviere die Hardwarebeschleunigung.'));
}
