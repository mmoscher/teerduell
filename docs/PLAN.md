# Teerduell – Entwicklungsplan

Eigenständiges 2,5D-Arcade-Rennspiel im Geist der Zeit um 2000. Name, Fahrzeuge,
Strecken, Grafik, Sound und Texte entstehen neu; es wird nichts aus einem bestehenden Spiel übernommen.

## Anforderungen
| Nr. | Anforderung | Umsetzung |
|---|---|---|
| A1 | Nur über GitHub Pages spielbar | Statische Webseite, Spiel unter `/spiel/`, Veröffentlichung per GitHub Actions |
| A2 | 2,5D | Simulation in der Ebene plus Höhe; schräge isometrische Kamera, Verfolgerkamera umschaltbar |
| A3 | Multiplayer übers Internet, z. B. mit 3 Handys | WebRTC direkt zwischen den Geräten, Beitritt per Raumcode, bis 8 Fahrzeuge; der Gastgeber rechnet das Rennen |
| A4 | 15 bis 20 Strecken | 18 Strecken in 6 Cups |
| A5 | Handysteuerung | Touch mit mehreren Fingern, Auto-Gas, wahlweise Neigung |

## Architektur
- `src/shared/types.ts`: verbindliche Schnittstellen zwischen allen Teilen
- `src/shared/content`: Strecken und Fahrzeuge (nur Daten)
- `src/shared/sim`: deterministische Simulation mit 60 Hz, KI, Rennregeln; kein DOM
- `src/shared/room`: Raum- und Rennlogik des Gastgebers, unabhängig vom Transport
- `src/client/net`: PeerJS-Verbindung mit Vorhersage und Interpolation
- `src/client`: Three.js-Darstellung, Menüs, HUD, Sound (zur Laufzeit erzeugt)
- `site`, `scripts/build-site.ts`: Webseite

## Meilensteine
1. Planung: Spielkonzept, Strecken, Fahrzeuge
2. Offline spielbar: Einzelrennen, Cup, Zeitfahren
3. Internet-Multiplayer
4. Tests und Veröffentlichung

Tracking: Linear-Projekt „Teerduell“.

## Verbindungsaufbau
GitHub Pages kann keine Geräte vermitteln. Dafür dient der öffentliche PeerJS-Vermittlungsdienst;
die Renndaten laufen direkt zwischen den Geräten oder, wenn ein Netz das verhindert, über ein TURN-Relay.
