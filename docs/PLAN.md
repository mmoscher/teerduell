# Teerduell – Entwicklungsplan

Eigenständiges 2,5D-Arcade-Rennspiel im Geist der Zeit um 2000. Name, Fahrzeuge,
Strecken, Grafik, Sound und Texte entstehen neu; es wird nichts aus einem bestehenden Spiel übernommen.

## Anforderungen
| Nr. | Anforderung | Umsetzung |
|---|---|---|
| A1 | Linux, macOS, Windows 11 | Electron-Pakete, gebaut per GitHub Actions |
| A2 | 2,5D | Simulation in der Ebene plus Höhe; schräge isometrische Kamera, Verfolgerkamera umschaltbar |
| A3 | Multiplayer übers Internet | Autoritativer WebSocket-Server, Raumcodes, bis 8 Fahrzeuge |
| A4 | 15 bis 20 Strecken | 18 Strecken in 6 Cups |

## Architektur
- `src/shared/types.ts`: verbindliche Schnittstellen zwischen allen Teilen
- `src/shared/content`: Strecken und Fahrzeuge (nur Daten)
- `src/shared/sim`: deterministische Simulation mit 60 Hz, KI, Rennregeln; kein DOM
- `src/server`: Lobby und Rennserver, 20 Snapshots pro Sekunde
- `src/client/net`: Netzwerkclient mit Vorhersage und Interpolation
- `src/client`: Three.js-Darstellung, Menüs, HUD, Sound (zur Laufzeit erzeugt)
- `electron`: Desktop-Hülle

## Meilensteine
1. Planung: Spielkonzept, Strecken, Fahrzeuge
2. Offline spielbar: Einzelrennen, Cup, Zeitfahren
3. Internet-Multiplayer
4. Tests und Builds

Tracking: Linear-Projekt „Teerduell“.
