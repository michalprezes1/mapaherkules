# Mapy Batymetryczne PZW Katowice

Interaktywna aplikacja mobilna (**PWA** dla Androida i iOS oraz natywna aplikacja **Android APK** w Capacitor) z mapami batymetrycznymi łowisk PZW Katowice (**Zalew**, **Herkules**, **Ciągowice** i kolejne dodawane zbiorniki).

## Funkcje

- **Automatyczna aktualizacja map przy każdym otwarciu (OTA)** — zarówno zainstalowana aplikacja **Android `.apk`**, jak i **PWA** sprawdzają przy każdym uruchomieniu (oraz powrocie z tła), czy pojawiły się nowe lub zmienione zbiorniki na GitHub Pages, pobierają **wyłącznie zmienione pliki** i zapisują je lokalnie do pracy offline.
- **Praca offline nad wodą** — silnik Leaflet oraz wszystkie mapy głębokości, cieniowanie 3D i siatki głębokości działają bez internetu.
- **Natywny GPS** — pozycja na mapie z okręgiem dokładności, bieżący odczyt głębokości w punkcie GPS oraz automatyczna blokada wygaszania ekranu (Wake Lock).
- **Przedziały głębokości i legenda** — przełączanie skoku (`0.25 m`, `0.5 m`, `0.75 m`, `1 m`), cieniowanie 3D rzeźby dna, suwak przezroczystości oraz rozwijana skala kolorów po dotknięciu odczytu głębokości.
- **Pomiar odległości** — wielopunktowy pomiar z podsumowaniem i obsługą przycisku Wstecz na Androidzie.

---

## Jak dodać lub zaktualizować zbiorniki (przez przeglądarkę na GitHubie)

Nie musisz instalować Node.js ani ponownie instalować `.apk` na telefonie:

1. Otwórz na GitHubie folder **[`imports/`](./imports/)**.
2. Kliknij **Add file → Upload files**, wrzuć swój nowy plik **`index.html`** ze wszystkimi aktualnymi zbiornikami i kliknij **Commit changes**.
   - *(Opcjonalnie)* Jeśli chcesz tylko **dopisać** pojedynczy zbiornik bez usuwania obecnych, nazwij plik z przedrostkiem `dodaj-` (np. `dodaj-pogoria.html`).
3. GitHub Actions automatycznie rozpakuje mapy do `data/`, usunie tymczasowy plik z `imports/`, zaktualizuje cache PWA, odświeży GitHub Pages oraz zbuduje aktualną paczkę `.apk`.
4. Przy kolejnym otwarciu aplikacji na telefonie nowe zbiorniki pobiorą się automatycznie i od razu pojawią na mapie.

---

## Instalacja na telefonie

### 1. PWA (Android i iPhone / iOS)
Otwórz w przeglądarce telefonu: **https://michalprezes1.github.io/mapaherkules/**
- **Android (Chrome)**: kliknij **Zainstaluj** w dolnym banerze lub menu `⋮` → **Zainstaluj aplikację / Dodaj do ekranu głównego**.
- **iPhone (Safari)**: kliknij **Udostępnij** → **Do ekranu początkowego**.

### 2. Natywna aplikacja Android (`.apk`)
Pobierz najnowszy plik `Mapy-Batymetryczne-PZW-Katowice.apk` z zakładki **[Releases](https://github.com/michalprezes1/mapaherkules/releases)** i zainstaluj na telefonie.

---

## Komendy lokalne

```bash
npm install
npm run copy:vendor                                    # kopiuje lokalny Leaflet do vendor/leaflet/
node scripts/extract-from-export.mjs eksport.html      # zastępuje mapy zawartością eksportu
node scripts/extract-from-export.mjs nowy.html --append # dopisuje nowe zbiorniki do istniejących
npm run cap:sync                                       # synchronizuje www/ i pluginy z android/
npm run android:apk                                    # buduje android/app/build/outputs/apk/debug/app-debug.apk
```
