# Teerduell – Spielkonzept

Kurze, dichte Arcade-Rennen aus schräger Vogelperspektive: sofort verständlich, mit Drift und Nitro als Tiefe.
Strecken, Fahrzeuge, Cups und Texte sind Eigenentwicklungen. Zahlen in diesem Dokument sind Zielwerte für die
Simulation; maßgeblich für Strecken und Fahrzeuge sind die Daten in `src/shared/content`.

## Spielkern
1. Strecke und Fahrzeug wählen, Countdown (3 s), Rennen über 3 bis 4 Runden, 1 bis 8 Fahrzeuge.
2. Saubere Linie fahren, in Kurven driften und damit Nitro aufladen, Nitro auf Geraden einsetzen.
3. Gefahren und Rempler vermeiden: Schaden kostet Tempo bis zum Rennende.
4. Ergebnis, Bestzeit oder Cup-Punkte, sofortiger Neustart.

Ein Rennen dauert etwa 1 bis 3 Minuten.

## Steuerung
| Aktion | Tastatur | Gamepad |
|---|---|---|
| Gas / Bremse und Rückwärts | Pfeil hoch / runter oder W / S | RT / LT |
| Lenken | Pfeil links / rechts oder A / D | linker Stick |
| Handbremse | Leertaste | A |
| Nitro | Umschalt | X |
| Kamera wechseln | C | Y |
| Pause | Esc | Start |

Online hält die Pause das Rennen nicht an, sie öffnet nur das Menü.

## Spielmodi
- **Einzelrennen:** freie Wahl von Strecke, Fahrzeug, Rundenzahl und 0 bis 7 Bots.
- **Cup:** 3 Strecken in fester Reihenfolge gegen 7 Bots, Wertung nach Punkten.
- **Zeitfahren:** allein, ohne Bots; beste Runde und beste Gesamtzeit werden lokal je Strecke gespeichert.
- **Online:** Raumcode, bis 8 Fahrzeuge, freie Plätze optional mit Bots. Der Host wählt Strecke, Runden und Bots.

## Fahrgefühl
- Direkt und verzeihend: Reaktion auf Lenkung unter 0,1 s, kein Überschlagen, kein Festfahren.
- 0 auf 80 % Höchsttempo in etwa 4 bis 6 s; Vollbremsung aus Höchsttempo in etwa 2 s.
- Enge Kurven (Radius 22 bis 30 m) verlangen Bremsen oder Drift, Bögen ab etwa 70 m gehen fast mit Vollgas.
- Die Handbremse löst das Heck kontrolliert. Gegenlenken fängt den Drift in unter 0,5 s ab.
- Beim Lenken hilft `handling` in engen Folgen, `grip` in langen Bögen. Hohe `mass` gewinnt Rempler.

| Untergrund | Haftung | Höchsttempo |
|---|---|---|
| Asphalt | 100 % | 100 % |
| Schotter | etwa 65 % | etwa 90 % |
| Eis | etwa 35 % | 100 % |
| Neben der Strecke | etwa 55 % | etwa 50 % |

| Gefahr | Wirkung |
|---|---|
| Öl | etwa 1 s kaum Haftung |
| Pfütze | bremst leicht, weniger Haftung |
| Boostfeld | kurzer Schub über das Höchsttempo hinaus |
| Rampe | Sprung; in der Luft keine Lenkung und kein Antrieb |

## Nitro und Schaden
- Start mit halbem Tank. Driften über 8 m/s füllt ihn in etwa 5 s Driftzeit, Zeitablauf nur sehr langsam.
- Ein voller Tank reicht etwa 3 s: deutlich mehr Schub, Höchsttempo etwa +20 %.
- Schaden entsteht nur bei harten Treffern (ab etwa 8 m/s Aufprall), leichte Berührungen sind frei.
- Voller Schaden senkt das Höchsttempo um etwa 20 %. Rempler allein richten höchstens 90 % an. Niemand scheidet aus.
- Nach jedem Rennen ist das Fahrzeug repariert, auch im Cup.

## Items, Ausrüstung und Wracks
Alles im Baustellen-Thema und eine Eigenentwicklung. Werte: `src/shared/content/garage.ts` (Preise, Munition, Abklingzeit) und
`TUNING` in `src/shared/sim/items.ts` (Schaden, Reichweiten).

- **Kisten:** 3 bis 5 Reihen je Runde. Sie geben ein Einmal-Item und etwas Munition für den leersten Platz und sind nach 5 s zurück.
  Hinten kommen eher Reserverad, Abschleppseil und Blitzer, vorn eher Teer, Hupe und Pannendienst.
- **Ausrüstung:** drei Plätze (Front, Heck, Spezial) mit Munition je Rennen und Abklingzeit. In den ersten 3 s schießt niemand.
- **Schaden eines Treffers** = Grundwert × Stufe × Trefferqualität × Panzerung × Masse.
  Grundwerte: Schraube 1,5 %, Leitkegel 18 %, Rüttelplatte 22 %, Reserverad 35 %. Stufe 1 / 2 / 3: × 1 / 1,2 / 1,4.
  Volltreffer × 1, Streifschuss × 0,4. Karosserie: -12 % je Stufe. Schwere Autos stecken mehr weg.
- **Wrack:** Bei 100 % ist das Auto für 2 s zerstört. Es kommt genau an der Abschussstelle zurück (sonst am nächsten Punkt der Fahrbahn),
  repariert und 2,5 s geschützt, solange es selbst nichts einsetzt. Runde, Fortschritt, Munition und Item bleiben.
- **Fahrgefühl zuerst:** Bremsen, Schleudern und Stören addieren sich nie; nach einem Dreher sind 2 s Ruhe. Beim Dreher nimmt die
  Straße das Auto mit, damit niemand hilflos in der Wand landet.
- **Tuning:** ein voll ausgebautes Auto ist etwa 6 % je Runde schneller (rund 2,5 s). Bots passen sich dem Schnitt der Menschen und der
  Strecke an.
- Gemessen mit 8 Bots über alle Strecken: etwa 3 Wracks je Rennen ohne Ausbau, etwa 5 bis 6 mit voller Ausrüstung.

## Cup-Wertung
| Platz | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|---|
| Punkte | 10 | 8 | 6 | 5 | 4 | 3 | 2 | 1 |

Nicht beendetes Rennen: 0 Punkte. Bei Gleichstand zählt die Zahl der Siege, danach die Platzierung im letzten Rennen.
Pokale gibt es für Gesamtplatz 1 bis 3. Alle Cups sind von Anfang an spielbar.

## Strecken
Schwierigkeit 1 (leicht) bis 5 (schwer).

| Cup | Strecke | Thema | Länge | Breite | Runden | Schw. | Charakter |
|---|---|---|---|---|---|---|---|
| Kieselstein-Cup | Hafenrund | Hafen | 750 m | 18 m | 4 | 1 | reines Oval zum Einstieg |
| Kieselstein-Cup | Birkenbogen | Wald | 1010 m | 17 m | 3 | 1 | Bohnenform mit sanfter Kuppe |
| Kieselstein-Cup | Strandkorballee | Küste | 1260 m | 17 m | 3 | 1 | lange, schnelle Bögen |
| Funkenflug-Cup | Laternenviertel | Stadt | 1320 m | 15 m | 3 | 2 | rechtwinklige Häuserblocks |
| Funkenflug-Cup | Glutpfanne | Wüste | 1290 m | 17 m | 3 | 2 | lange Gerade mit Rampe, Schotterschikane |
| Funkenflug-Cup | Schichtwechsel | Industrie | 1620 m | 15 m | 3 | 2 | zwei Kehren um eine Halle |
| Raureif-Cup | Raureifschleife | Schnee | 1320 m | 16 m | 3 | 2 | zwei Eispassagen |
| Raureif-Cup | Geröllsattel | Gebirge | 1510 m | 14 m | 3 | 3 | Anstieg auf Schotter, Sprung am Sattel |
| Raureif-Cup | Kranballett | Hafen | 1450 m | 14 m | 3 | 3 | Schikanen, verengte Fahrbahn |
| Neonnacht-Cup | Neonknoten | Nacht | 1680 m | 15 m | 3 | 3 | schräge Acht mit Brücke |
| Neonnacht-Cup | Klippensprung | Küste | 1600 m | 14 m | 3 | 3 | Welle aus Wechselkurven, lange Zielgerade |
| Neonnacht-Cup | Moosgrund | Wald | 1890 m | 14 m | 3 | 3 | verwinkelte Waldstrecke, viel Schotter |
| Hitzewelle-Cup | Skorpionstachel | Wüste | 2120 m | 14 m | 3 | 4 | eingerollter Schwanz mit enger Spitzkehre |
| Hitzewelle-Cup | Hochofen Neun | Industrie | 1860 m | 14 m | 3 | 4 | Kringel unter der eigenen Brücke |
| Hitzewelle-Cup | Kreuzviertel | Stadt | 1710 m | 13 m | 3 | 4 | enge 90-Grad-Kurven, Hochstraße |
| Teerkronen-Cup | Wolkentreppe | Gebirge | 2160 m | 13 m | 3 | 5 | Serpentinen auf 44 m Höhe, Schotterabfahrt |
| Teerkronen-Cup | Polarlichtpass | Schnee | 1870 m | 13 m | 3 | 5 | drei Eispassagen, kaum Geraden |
| Teerkronen-Cup | Teerkrone | Nacht | 2070 m | 13 m | 3 | 5 | zwei Schleifen, zwei Brückenquerungen |

## Fahrzeuge
| Fahrzeug | Höchsttempo (m/s) | Beschl. (m/s²) | Grip | Lenkung (rad/s) | Masse (kg) |
|---|---|---|---|---|---|
| Brummkreisel | 48 | 15 | 0,84 | 3 | 760 |
| Feldhase 4 | 50 | 13 | 0,95 | 2,5 | 1250 |
| Morgenrot GT | 54 | 12,5 | 0,86 | 2,5 | 1150 |
| Querfalter | 55 | 14 | 0,7 | 2,8 | 1020 |
| Kielwasser | 56 | 11 | 0,93 | 2,2 | 1200 |
| Rammbart | 53 | 11,5 | 0,88 | 1,9 | 2000 |
| Nachtschicht S | 59 | 12 | 0,79 | 2,2 | 1300 |
| Donnerkeil 8 | 62 | 11,5 | 0,80 | 1,8 | 1500 |
