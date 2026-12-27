# Mapy Batymetryczne PZW Katowice

Interaktywna aplikacja mobilna (**PWA** dla Androida i iOS oraz natywna aplikacja **Android APK** w Capacitor) z mapami batymetrycznymi łowisk PZW Katowice (**Zalew**, **Herkules**, **Ciągowice**).

## Funkcje

- **Praca offline nad wodą** — silnik Leaflet oraz wszystkie mapy głębokości, cieniowanie 3D i siatki głębokości są zapisane lokalnie (nie wymagają internetu; podkłady satelitarne Google/Geoportal są automatycznie cache’owane w PWA).
- **Natywny GPS** — pozycja na mapie z okręgiem dokładności, bieżący odczyt głębokości w punkcie GPS oraz automatyczna blokada wygaszania ekranu (Wake Lock) podczas aktywnego śledzenia.
- **Przedziały głębokości i legenda** — przełączanie skoku (`0.25 m`, `0.5 m`, `0.75 m`, `1 m`), cieniowanie 3D rzeźby dna, suwak przezroczystości oraz rozwijana skala kolorów po dotknięciu odczytu głębokości.
- **Pomiar odległości** — wielopunktowy pomiar w metrach/kilometrach z podsumowaniem i obsługą przycisku Wstecz na Androidzie.
- **Zapamiętywanie ustawień** — ostatnio oglądany zbiornik, podkład, skok głębokości, 3D i przezroczystość zapisywane są lokalnie.

---

## Instalacja na telefonie

### 1. PWA (Android i iPhone / iOS)

Otwórz w przeglądarce telefonu stronę GitHub Pages:
**https://michalprezes1.github.io/mapaherkules/**

- **Android (Chrome)**: kliknij przycisk **Zainstaluj** w dolnym banerze lub menu `⋮` → **Dodaj do ekranu głównego / Zainstaluj aplikację**.
- **iPhone (Safari)**: kliknij ikonę **Udostępnij** → **Do ekranu początkowego**.

### 2. Natywna aplikacja Android (`.apk`)

- Po każdym `git push` na gałąź `main` workflow **Build Android APK** w zakładce **Actions** na GitHubie buduje gotowy plik `Mapy-Batymetryczne-PZW-Katowice.apk` (do pobrania z sekcji *Artifacts*).
- Wypchnięcie tagu wersji (np. `git tag v1.0.0 && git push origin v1.0.0`) automatycznie tworzy **GitHub Release** z bezpośrednim linkiem do pliku `.apk`.

---

## Budowanie lokalne i aktualizacja danych

### Wymagania
- Node.js 20+
- Do budowania APK lokalnie: JDK 21 oraz Android SDK (API 35)

### Komendy

```bash
npm install
npm run copy:vendor   # kopiuje lokalny Leaflet do vendor/leaflet/
npm run build:web     # buduje paczkę webową do www/
npm run cap:sync      # synchronizuje www/ i pluginy z projektem android/
npm run android:apk   # buduje plik android/app/build/outputs/apk/debug/app-debug.apk
```

### Aktualizacja map z nowego pliku eksportu HTML

Jeśli wygenerujesz nowy jednoplikowy eksport HTML z danymi batymetrycznymi (`const DATA = {...}`):

```bash
node scripts/extract-from-export.mjs sciezka/do/eksportu.html
npm run cap:sync
```

Skrypt rozpakuje nowe warstwy PNG i siatki głębokości do `data/`, a zarówno PWA (`sw.js` pobiera listę zasobów dynamicznie z `data/manifest.json`), jak i aplikacja Android automatycznie uwzględnią nowe zbiorniki.
