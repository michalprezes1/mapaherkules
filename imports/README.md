# Wrzuć tutaj plik `index.html` z nowymi mapami

Aby zaktualizować mapy w aplikacji (zarówno **PWA**, jak i już zainstalowanej aplikacji **Android `.apk`**):

1. Kliknij powyżej **Add file → Upload files**.
2. Przeciągnij swój wygenerowany plik **`index.html`** ze wszystkimi zbiornikami i kliknij **Commit changes**.
3. Poczekaj ok. 1–2 minuty — GitHub Actions automatycznie:
   - rozpakuje wszystkie zbiorniki z `imports/index.html` do `data/`,
   - usunie tymczasowy plik z folderu `imports/`,
   - opublikuje nowe mapy na GitHub Pages oraz zaktualizuje wersję cache.
4. Przy **każdym kolejnym otwarciu aplikacji na telefonie** (PWA i Android `.apk`) nowe mapy pobiorą się automatycznie i zapiszą do pracy offline — **bez ponownej instalacji APK**.

> **Chcesz tylko dopisać jedno nowe łowisko** bez usuwania dotychczasowych? Nazwij plik np. `dodaj-nowezbiornik.html` (z przedrostkiem `dodaj-`) i wrzuć go tutaj tak samo.
