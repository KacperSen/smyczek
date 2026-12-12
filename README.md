# Smyczek

Edytor nut na skrzypce w przeglądarce: https://kacpersen.github.io/smyczek/

## Uruchomienie u siebie

```bash
npm install
npm run dev      # serwer deweloperski z podglądem na żywo
npm test         # testy
npm run build    # wersja produkcyjna w katalogu dist/
```

Po wypchnięciu na gałąź `main` GitHub Actions uruchamia testy, buduje stronę i publikuje ją na GitHub Pages.

## Budowa

| Katalog | Co zawiera |
|---|---|
| `src/model` | model utworu (nuty, pięciolinie, zmiany tonacji/metrum), walidacja i migracja starych plików, operacje edycji |
| `src/render` | układ taktów i rysowanie nut w SVG |
| `src/audio` | syntezator skrzypiec i zamiana nut na zdarzenia dźwiękowe |
| `src/io` | link do utworu, MIDI, PNG, MusicXML (import i eksport, także .mxl) |
| `src/tools` | stroik i metronom |
| `src/main.ts` | interfejs: zaznaczanie, klawiatura, przyciski |
| `tests` | testy (Vitest) |

Format pliku `.json` (wersja 2): `{ version: 2, title, composer, tempo, ts, key, parts: [{ name, notes }], marks: { [takt]: { key, ts, repStart, repEnd, volta } } }`.
Stare pliki i linki (jedna pięciolinia, `notes` na najwyższym poziomie) otwierają się bez zmian.
