# Positivitijd

Positivitijd is een lichtgewicht, statische website met een dagelijks
vernieuwde selectie positieve verhalen van vertrouwde Nederlandse nieuwsmedia:
NOS, Trouw, de Volkskrant, RTL Nieuws, NRC, AD en NU.nl. Je scant de koppen en korte
samenvattingen en klikt in één keer door naar het originele artikel.

De site draait volledig in de browser: geen framework, geen database en geen
buildstap nodig om `index.html` lokaal te openen. De dagelijkse update draait
automatisch via GitHub Actions; Netlify publiceert de nieuwste versie.

## Openen

Dubbelklik op `index.html` om de site lokaal in je browser te openen. Dat werkt
direct vanuit de map, zonder server. De webfonts komen van Google Fonts; zonder
internet valt de pagina terug op systeemfonts.

## Bestanden

| Bestand | Functie |
| --- | --- |
| `index.html` | De opbouw van de pagina: header, verhalen met zoek- en filterbalk, bronnenoverzicht en footer. |
| `styles.css` | Alle vormgeving: kleuren, typografie, kaarten, responsieve indeling en bewegingsinstellingen. |
| `data.js` | De geselecteerde artikelen, de nieuwsbronnen en de datum van de laatste update. |
| `app.js` | Filteren op categorie, zoeken, sorteren, teller, lege staat en de knop "Verras me". |
| `scripts/update-news.mjs` | Haalt de RSS-feeds op, laat de AI een selectie en samenvattingen maken en werkt `data.js` en `automation/history.json` bij. |
| `scripts/build-site.mjs` | Kopieert de vier websitebestanden naar `dist/` voor Netlify. |
| `automation/history.json` | Onthoudt welke verhalen de afgelopen dagen zijn gebruikt, zodat ze niet steeds terugkomen. |
| `.github/workflows/update-news.yml` | Start de update elke dag automatisch en zet de wijzigingen terug in de repository. |
| `tests/update-news.test.mjs` | Geautomatiseerde tests met nagebootste feeds en AI-server. |
| `netlify.toml` | Netlify-configuratie: bouwcommando, publicatiemap, Node-versie en beveiligingsheaders. |
| `package.json` / `package-lock.json` | Node-afhankelijkheid (`fast-xml-parser`) en scripts voor bijwerken, testen en bouwen. |

## Wat kan de pagina?

- **Categorieën filteren** met de knoppen onder de zoekbalk (Samenleving, Natuur &
  klimaat, Gezondheid & wetenschap, Dieren, Sport, Wereld). Klik nogmaals of kies
  "Alles" om het filter op te heffen.
- **Zoeken** op titel, samenvatting, bron, categorie, datum en trefwoorden.
  Hoofdletters en accenten maken daarbij niet uit; meerdere zoekwoorden worden
  gecombineerd.
- **Sorteren** op nieuwste of oudste eerst.
- **Verras me** brengt je naar een willekeurig verhaal binnen de huidige selectie
  en licht het kort uit. Levert de zoekopdracht niets op, dan worden eerst de
  filters gewist.
- **Lege staat** met een knop om direct terug te gaan naar alle verhalen.
- **Bronlinks** openen steeds in een nieuw tabblad, met `rel="noopener noreferrer"`.
- **Toegankelijk**: semantische opbouw, een skip-link, zichtbare focus, een
  `aria-live`-teller en respect voor `prefers-reduced-motion`.

## Hoe de dagelijkse update werkt

1. GitHub Actions start elke dag om 04:30 UTC (05:30 in de winter, 06:30 in de
   zomertijd). GitHub kan de start op drukke momenten enkele minuten uitstellen.
2. `scripts/update-news.mjs` haalt de publieke RSS-feeds van de zeven bronnen op:
   6 NOS-feeds (algemeen, binnenland, buitenland, economie, tech, opmerkelijk),
   8 NU.nl-feeds (algemeen, binnenland, buitenland, economie, tech,
   entertainment, sport, opmerkelijk) en 1 feed per overige bron. Alleen feeds
   van de afgelopen 48 uur blijven over.
3. Liveblogs, nieuwsuitzendingen, video's, podcasts, opinie, recensies en
   serviceartikelen worden overgeslagen. Verhalen die de afgelopen 8 dagen al
   zijn gekozen, worden vermeden. Dezelfde kop uit meerdere bronnen telt één keer.
4. De AI-aanbieder krijgt alleen de koppen, rubrieken, korte RSS-omschrijvingen
   en links te zien. De AI kiest maximaal 14 positieve, gevarieerde verhalen
   (streefdoel 8 tot 14, maximaal 5 per bron), kiest per verhaal een categorie,
   schrijft een korte eigen samenvatting van 1 tot 2 zinnen en geeft 3 tot 6
   trefwoorden.
5. Het script controleert het antwoord: bestaande categorieën, geldige
   samenvattingen, https-links die echt naar de betreffende nieuwsbron wijzen,
   geen video- of livebloglinks, maximaal 5 verhalen per bron en geen eerder
   gebruikt verhaal. NOS-korte links (`nos.nl/l/...`) worden omgeleid naar de
   definitieve artikel-URL.
6. Bij succes worden `data.js` en `automation/history.json` bijgewerkt en
   gecommit. Die push laat Netlify de site automatisch opnieuw bouwen en
   publiceren.
7. Mislukt de update (te weinig feeds bereikbaar, ongeldige API-sleutel, geen
   geldig AI-antwoord of te weinig bruikbare verhalen), dan stopt het script met
   een foutmelding. `data.js` blijft dan ongewijzigd: de site houdt de vorige
   selectie en GitHub mailt de falende workflow naar de repository-eigenaar.

De huidige editie in `data.js` is de met de hand samengestelde startselectie van
23 december 2026 (14 verhalen). Elke dagelijkse run vervangt die door een nieuwe
selectie.

## Eenmalige installatie: GitHub en Netlify

Je hebt een GitHub-account, een Netlify-account en een AI-API-sleutel nodig.
Een GitHub-repository kan privé of openbaar zijn; Netlify kan beide importeren.
De onderstaande stappen hoef je maar één keer te doen.

### 1. Project in GitHub zetten

Maak op GitHub een lege repository aan, bijvoorbeeld `positivitijd` (zonder
README of `.gitignore`). Zet daarna de projectmap in die repository. Met Git op
de computer:

```powershell
git init
git add .
git commit -m "Positivitijd"
git branch -M main
git remote add origin https://github.com/<jouw-gebruikersnaam>/positivitijd.git
git push -u origin main
```

Geen Git op de computer? Installeer Git of GitHub Desktop, of gebruik GitHub
Desktop via **Add local repository** en daarna **Publish repository**.

### 2. AI-sleutel en model instellen in GitHub

Nog geen AI-sleutel? Dat blokkeert het live zetten niet. Je kunt GitHub en
Netlify al inrichten; de site draait dan met de huidige selectie in `data.js`.
De dagelijkse update werkt pas zodra `AI_API_KEY` is toegevoegd. Zonder sleutel
faalt de workflow met een duidelijke melding en blijft de huidige selectie staan.

**Een sleutel aanvragen.** Kies één aanbieder; de genoemde modellen en prijzen
waren op 23 december 2026 actueel. Controleer ze bij de aanbieder voordat je
gaat betalen; modelnamen veranderen regelmatig.

- **Google Gemini (aanbevolen om gratis te beginnen).** Log in op
  [Google AI Studio](https://aistudio.google.com/) met een Google-account, ga
  naar **API Keys** en maak een sleutel aan. Gebruik `AI_PROVIDER = gemini` en
  `AI_MODEL = gemini-3.8-flash` (of `gemini-3.5-flash-lite`). De gratis laag
  heeft beperkte limieten en gebruikt je invoer om Google-producten te
  verbeteren; het project moet soms met een telefoon worden geverifieerd. Voor
  één aanroep per dag met publieke nieuwskoppen is de gratis laag meestal ruim
  genoeg.
- **OpenAI (betaald, vanaf 5 dollar prepaid).** Log in op
  [platform.openai.com](https://platform.openai.com/), voeg bij **Billing**
  tegoed toe en maak een sleutel aan bij **API keys**. Gebruik
  `AI_PROVIDER = openai` en `AI_MODEL = gpt-6-luna`. Een ChatGPT-abonnement
  geeft geen API-tegoed.
- **Anthropic (betaald).** `AI_PROVIDER = anthropic`, `AI_MODEL = claude-haiku-5-5`.
- **DeepSeek (betaald).** `AI_PROVIDER = deepseek`, `AI_MODEL = deepseek-flash`.
- **OpenRouter (betaald, één sleutel voor veel modellen).**
  `AI_PROVIDER = openrouter`, `AI_MODEL = openai/gpt-6-luna`.

De gratis Gemini-laag kost niets. Bij betaalde providers kost één dagelijkse
aanroep met ongeveer 230 koppen en korte omschrijvingen ruwweg 0,3 tot 2,5
dollarcent, afhankelijk van het model en de promptgrootte.

Ga in de repository naar **Settings → Secrets and variables → Actions**:

- Maak bij **Secrets** een secret `AI_API_KEY` aan met de API-sleutel van je
  AI-aanbieder. Deze sleutel is versleuteld en komt niet in de code of logs.
- Maak bij **Variables** (niet bij Secrets) deze variabelen aan:

| Variabele | Voorbeeld | Toelichting |
| --- | --- | --- |
| `AI_PROVIDER` | `gemini` | `gemini`, `openai`, `anthropic`, `deepseek` of `openrouter`. |
| `AI_MODEL` | `gemini-3.8-flash` | Modelnaam die jouw account ondersteunt. |

Als `AI_MODEL` leeg blijft, gebruikt het script een standaardmodel per provider:
`gpt-6-luna` (openai), `claude-haiku-5-5` (anthropic), `deepseek-flash`
(deepseek), `gemini-3.8-flash` (gemini) en `openai/gpt-6-luna` (openrouter).
Aanbieders wijzigen hun modelnamen regelmatig; stel daarom bij voorkeur zelf
een actueel model in. Als `AI_PROVIDER` leeg is, leidt het script de provider af
uit de modelnaam (`claude...`, `gemini...`, `deepseek...`, een `/` betekent
OpenRouter, anders OpenAI).

Optioneel kun je met deze repository-variabelen de selectie bijsturen:

| Variabele | Standaard | Betekenis |
| --- | --- | --- |
| `MAX_ARTICLES` | `14` | Maximaal aantal verhalen per editie (5–24). |
| `MIN_ARTICLES` | `6` | Minimaal aantal geldige verhalen; anders faalt de update en blijft de oude selectie staan. |
| `MAX_PER_SOURCE` | `5` | Maximaal aantal verhalen per nieuwsbron (1–8). |
| `MAX_AGE_HOURS` | `48` | Hoeveel uur terug de feeds worden bekeken (6–168). |
| `HISTORY_DAYS` | `8` | Hoeveel dagen eerder gekozen verhalen worden vermeden (1–30). |

### 3. Eerste handmatige testrun

Heb je al een AI-sleutel? Ga dan naar **Actions → Dagelijkse nieuwsupdate →
Run workflow → Run workflow**. Zonder sleutel kun je deze stap overslaan en
later terugkomen.

Na ongeveer een halve minuut zie je of de run is geslaagd. Bij succes verschijnt
een nieuwe commit met daarin de bijgewerkte `data.js` en
`automation/history.json`. Bij een fout staat de oorzaak in de logregels van de
workflow; de bestaande `data.js` blijft dan staan.

GitHub Actions moet schrijfrechten hebben. Dat regelt de workflow zelf via
`permissions: contents: write`. Staat op de repository een branch protection
die directe pushes blokkeert, dan moet je die voor de bot toestaan of de
workflow via een pull request laten werken.

### 4. Netlify koppelen

1. Log in op Netlify en kies **Add new site → Import an existing project**.
2. Kies **GitHub**, geef Netlify toegang tot de repository en selecteer
   `positivitijd`.
3. Netlify leest `netlify.toml` en vult het bouwcommando
   `node scripts/build-site.mjs` en de publicatiemap `dist` al in. Controleer
   dat en klik op **Deploy site**. Eventueel kun je `NODE_VERSION = "22"` ook
   nog handmatig instellen; `netlify.toml` doet dat al.
4. Netlify bouwt alleen de vier websitebestanden in `dist/`. De AI-sleutel is
   daar niet nodig en hoort niet in Netlify te staan.
5. Elke nieuwe commit — dus ook de dagelijkse commit van GitHub Actions —
   laat Netlify automatisch opnieuw publiceren. Een eigen domein koppel je
   later via **Domain management**.

De Netlify-configuratie voegt beveiligingsheaders toe (CSP, `X-Frame-Options`,
`nosniff`, referrer- en permissionsbeleid) en zet caching op
`must-revalidate`, zodat bezoekers na een update direct de nieuwe verhalen zien.

## Lokaal draaien en testen (optioneel)

Je hebt Node.js 20 of nieuwer nodig. In PowerShell:

```powershell
npm install
npm test
npm run build
```

`npm test` draait de tests met nagebootste feeds en AI-server; er is geen
netwerkverbinding of echte API-sleutel nodig. `npm run build` vult `dist/`.

Een echte update lokaal uitproberen:

```powershell
$env:AI_API_KEY = "jouw-sleutel"
$env:AI_PROVIDER = "gemini"
$env:AI_MODEL = "gemini-3.8-flash"
npm run update:dry   # haalt echte feeds op en vraagt de AI, maar wijzigt geen bestanden
npm run update       # werkt data.js en automation/history.json bij
```

Op macOS of Linux gebruik je `export AI_API_KEY=...` in plaats van `$env:...`.
Gebruik geen `.env`-bestand in de repository; de workflow gebruikt GitHub
Secrets. `NEWS_FEED_OVERRIDES` is alleen bedoeld voor tests en hoeft niet te
worden ingesteld.

## Verhalen of bronnen aanpassen

`data.js` blijft gewone JavaScript en mag met de hand worden aangepast. Let op:
de volgende automatische run vervangt `window.NEWS_ARTICLES` door een nieuwe
selectie. Wil je een verhaal structureel weren, zet de bijbehorende URL dan in
`automation/history.json` onder `used` met de datum van vandaag; binnen
`HISTORY_DAYS` wordt het dan overgeslagen.

Een artikel in `window.NEWS_ARTICLES` ziet er zo uit:

```js
{
  id: "unieke-korte-naam",
  title: "Exacte titel zoals bij de bron",
  url: "https://www.voorbeeld.nl/artikel",
  source: "nos",
  date: "2026-12-23",
  category: "Samenleving",
  summary: "Korte, eigen samenvatting in één of twee zinnen.",
  keywords: ["trefwoord", "nog een trefwoord"]
}
```

- `source` moet overeenkomen met een `key` uit `window.NEWS_SOURCES`.
- `date` staat in het formaat `JJJJ-MM-DD`; de sortering en de getoonde datum
  worden hieruit afgeleid.
- `category` is vrije tekst. Een nieuwe categorie krijgt automatisch een
  filterknop en een teller; voeg in `styles.css` eventueel een eigen kleur toe
  onder "Categoriekleuren" (klasse `cat-<naam>`).
- Schrijf een samenvatting in je eigen woorden en neem geen artikeltekst of
  beeldmateriaal over. De titel en de koppeling naar het originele artikel
  volstaan.
- `window.NEWS_META` bevat `updatedAt` (`JJJJ-MM-DD`), `updatedAtIso` en
  `articleCount`. De zichtbare datum in de header en bij "laatst bijgewerkt"
  wordt hieruit gevuld.

Een nieuwe bron toevoegen aan de automatische update doe je op twee plekken:

1. Voeg de bron toe aan `SOURCES` in `scripts/update-news.mjs`, inclusief de
   toegestane hostnamen en publieke RSS-feed-URL('s).
2. Draai `npm test` en daarna een handmatige workflow-run. `NEWS_SOURCES` in
   `data.js` wordt automatisch uit `SOURCES` opgebouwd.

## Bronnen, rechten en beperkingen

- Koppen, artikelen en merken zijn eigendom van de genoemde nieuwsmedia. De site
  neemt geen volledige artikelen of beeldmateriaal over; elke kaart linkt naar de
  oorspronkelijke publicatie. Sommige artikelen staan (deels) achter een
  betaalmuur.
- De samenvattingen zijn korte, eigen weergaven van de kern, gemaakt op basis
  van de kop en de RSS-omschrijving. Bij Trouw en de Volkskrant is de
  RSS-omschrijving vaak leeg; de AI is dan geïnstrueerd om alleen de kop te
  gebruiken en voorzichtig te formuleren.
- De koppen en korte omschrijvingen worden voor de selectie en samenvatting naar
  de gekozen AI-aanbieder gestuurd. Er worden geen volledige artikelteksten
  opgehaald; alleen NOS-korte links worden gevolgd om de definitieve URL te
  bepalen.
- De selectie en samenvattingen worden automatisch gemaakt. De AI kan zich
  vergissen in de toon of nadruk van een verhaal; bekijk een interessant verhaal
  altijd bij de bron. Mislukt een update, dan blijft de vorige editie staan.
- De feeds en AI-modellen kunnen wijzigen of tijdelijk niet bereikbaar zijn.
  GitHub mailt bij een mislukte workflow; controleer bij aanhoudende fouten de
  feed-URL's in `scripts/update-news.mjs` of de modelnaam in de repository-
  variabelen.
