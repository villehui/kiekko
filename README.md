# Kiekkokeskus 🏒

Puhelimelle tehty jääkiekkosivu: NHL- ja Liiga-tulokset, suomalaisten tilastot, sarjataulukot, pistepörssit ja uutiset suomeksi. Suosikit: **Kärpät, Carolina Hurricanes ja Florida Panthers**.

Data päivittyy automaattisesti neljä kertaa päivässä (klo 6.35, 9.20, 16.10 ja 21.55). Cloudflare Worker käynnistää päivitykset täsmällisesti, ja GitHub Actions hakee datan. Sivu julkaistaan ilmaiseksi GitHub Pagesissa. Käynnissä olevat ottelut päivittyvät sovellukseen noin 30 sekunnin välein Cloudflare Workerin kautta.

Live-seurannan, täsmällisten päivitysten ja kävijäseurannan käyttöönotto: katso **OHJE-LIVE.md**.

## Käyttöönotto (n. 15 min, tietokoneella helpoin)

1. **Luo GitHub-tili** osoitteessa https://github.com, jos sinulla ei vielä ole tiliä.
2. **Luo uusi repository:** oikean yläkulman **+** → *New repository*. Anna nimeksi esim. `kiekko`, valitse **Public** ja paina *Create repository*. GitHub Pages on ilmainen julkisille repoille.
3. **Lataa tiedostot:** valitse uuden repon sivulla *uploading an existing file*. Pura zip omalla koneellasi ja raahaa **kaikki tiedostot ja kansiot** sivulle, myös `.github`-kansio.
   - Jos `.github`-kansio ei siirry raahaamalla (piilokansio), luo se käsin: valitse *Add file → Create new file*, kirjoita nimeksi `.github/workflows/paivita.yml` ja liitä sisällöksi saman niminen tiedosto zipistä.
   - Paina lopuksi *Commit changes*.
4. **Ota sivu käyttöön:** valitse *Settings → Pages*. Valitse kohtaan **Source** vaihtoehto **GitHub Actions**.
5. **Aja päivitys ensimmäisen kerran:** valitse *Actions*-välilehti → *Päivitä kiekkodata* → **Run workflow**. Ajo kestää noin minuutin.
6. **Avaa sivu:** osoite on muotoa `https://KÄYTTÄJÄNIMI.github.io/kiekko/`. Löydät sen myös kohdasta *Settings → Pages*.

## Puhelimen aloitusnäytölle

- **iPhone (Safari):** avaa sivu → Jaa-painike → *Lisää Koti-valikkoon*.
- **Android (Chrome):** avaa sivu → ⋮-valikko → *Lisää aloitusnäytölle* tai *Asenna sovellus*.

Sen jälkeen sivu aukeaa kuin oma sovellus, ilman selaimen palkkeja.

## Muokkaaminen

- **Asetukset** (Workerin osoite, kävijäseurannan token, päivitysajat): tiedosto `asetukset.js`.

- **Suosikkijoukkueet:** muuta tiedoston `scripts/fetch-data.mjs` alussa olevaa `CONFIG`-osiota. NHL-joukkueet merkitään lyhenteillä (esim. `CAR`, `FLA`, `TOR`), Liiga-joukkue nimellä (esim. `Kärpät`). Muuta suosikkien korostusvärejä tarvittaessa tiedoston `index.html` kohdassa `ACCENT`.
- **Uutislähteet:** lisää RSS-syötteitä samaan `CONFIG`-osioon (`newsFeeds`).
- **Päivitysajat:** muuta tiedostoa `.github/workflows/paivita.yml`. Ajat ovat UTC-aikaa.

## Hyvä tietää

- NHL:n ja Liigan rajapinnat ovat samoja, joita nhl.com ja liiga.fi käyttävät. Niillä ei ole virallista dokumentaatiota, joten ne voivat joskus muuttua. Jos jokin osio ei päivity, edellinen data jää näkyviin, ja virheet näkyvät Actions-ajon lokissa ja `data.json`-tiedoston kentässä `errors`.
- Liigan pelaajatilastoissa ovat mukana kenttäpelaajat. Maalivahdit eivät ole tällä hetkellä mukana.
- Uutisista näytetään otsikko ja lyhyt ingressi. Juttu avautuu alkuperäiselle sivulle.
- GitHub voi viivästyttää ajastettuja ajoja 5–30 minuuttia ruuhka-aikoina.
