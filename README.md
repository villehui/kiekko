# Kiekkokeskus 🏒

Puhelimelle tehty jääkiekkosovellus: NHL:n ja Liigan tulokset, live-ottelut, suomalaisten NHL-tilastot, sarjataulukot, pelaajatilastot ja jääkiekkouutiset suomeksi.

**Sovellus:** https://villehui.github.io/kiekko/

Epävirallinen harrasteprojekti, ei yhteydessä NHL:ään tai Liigaan. Toimivuutta tai ylläpitoa ei luvata.

## Ominaisuudet

- **Omat:** käyttäjän valitsemat suosikkijoukkueet (edellinen ja seuraava peli, 5 viimeisintä), käynnissä olevat ottelut, suomalaiset sankarit ja tuoreimmat uutiset.
- **NHL:** tulokset maalintekijöineen ja laukausmäärineen, suomalaisten tilastot (viimeisin peli ja koko kausi), sarjataulukko, pelaajatilastot hakuineen ja maalivahtitaulukko (lajiteltavissa, mukana GSAA).
- **Liiga:** tulokset maalintekijöineen, maaliodottama ja ylivoima, sarjataulukko sekä kenttäpelaajien tilastot hakuineen.
- **Joukkuenäkymä:** joukkuetta napauttamalla viimeiset pelit, pistepörssin kärki ja maalivahdit.
- **Live:** käynnissä olevat ottelut päivittyvät noin 30 sekunnin välein, ja suosikkien sekä suomalaisten maaleista tulee ilmoitus.
- **Uutiset:** jääkiekko-otsikot Yleltä ja Google Uutisista, suodatus omien suosikkien mukaan.
- **Suosikit** tallentuvat käyttäjän laitteelle (localStorage). Tunnuksia ei tarvita, eikä henkilötietoja kerätä.
- Asennettavissa puhelimeen sovellukseksi (PWA).

## Arkkitehtuuri

```
NHL- ja Liiga-rajapinnat, RSS-syötteet
        │
        ▼
GitHub Actions: scripts/fetch-data.mjs ──► data/data.json (commit repoon)
        │                                      │
        │  käynnistää                          ▼
Cloudflare Worker (ajastus)             GitHub Pages julkaisee sivun
        │
        └─ /live ◄── sovellus kysyy käynnissä olevien pelien tilanteen 30 s välein
```

- **Datapäivitys** (`.github/workflows/paivita.yml`): hakee datan, tallentaa sen repoon ja julkaisee sivun GitHub Pagesiin. Jos jokin lähde ei vastaa, sen osion edellinen data säilyy.
- **Ajastus:** Cloudflare Worker käynnistää päivityksen Suomen aikaa klo **6.35, 7.45, 8.30, 9.20, 16.10 ja 21.55**. Kesä- ja talviaika huomioidaan automaattisesti. Workflow'ssa on lisäksi GitHubin oma varalla oleva ajastus, joka on usein myöhässä.
- **Live:** Worker (`cloudflare/worker.js`) hakee käynnissä olevien pelien tilanteen NHL:ltä ja Liigalta ja pitää vastauksen 20 s välimuistissa.
- **Sovellus** (`index.html`): yksi sivu ilman kirjastoja. Se tarkistaa uuden datan itse, kun se tulee näkyviin, ja 5 minuutin välein ollessaan auki.
- **Kävijäseuranta:** Cloudflare Web Analytics, ei evästeitä.

## Tiedostot

| Tiedosto | Sisältö |
|---|---|
| `index.html` | Koko sovellus: ulkoasu ja toiminnallisuus |
| `asetukset.js` | Workerin osoite, kävijäseurannan token ja päivitysajat |
| `scripts/fetch-data.mjs` | Datanhaku (Node 20+, ei riippuvuuksia). Oletussuosikit ja uutislähteet `CONFIG`-osiossa |
| `data/data.json` | Haettu data. Päivitystyö kirjoittaa tämän, älä muokkaa käsin |
| `cloudflare/worker.js` | Cloudflare Workerin koodi (live ja ajastus). Kopio, varsinainen ajossa oleva versio on Cloudflaressa |
| `.github/workflows/paivita.yml` | Datapäivitys ja julkaisu |
| `manifest.webmanifest`, `sw.js`, `icons/` | Puhelimeen asennettavuus |

## Ylläpito

- **Päivitysaikojen muuttaminen:** muuta `UPDATE_TIMES` tiedostossa `cloudflare/worker.js`, julkaise Worker uudelleen ja päivitä samat ajat `asetukset.js`-tiedoston kohtaan `paivitysajat`. Ajat ovat Suomen aikaa, ja minuuttien täytyy olla viidellä jaollisia, koska Worker herää 5 minuutin välein.
- **Workerin päivitys:** kun `cloudflare/worker.js` muuttuu, liitä uusi koodi Cloudflaressa kohtaan **Workers & Pages → kiekko-live → Edit code** ja paina **Deploy**. Repossa oleva tiedosto ei päivity Cloudflareen itsestään.
- **Workerin asetukset Cloudflaressa:**
  - Secret `GITHUB_TOKEN`: GitHubin fine-grained token, vain kiekko-repo, oikeus *Actions: Read and write*
  - Text `GITHUB_REPO`: `villehui/kiekko`
  - Cron Trigger: `*/5 * * * *`
- **GitHub-tokenin vanheneminen:** kun token vanhenee, ajastetut päivitykset loppuvat. Uusi token tehdään GitHubissa kohdassa *Settings → Developer settings → Personal access tokens → Fine-grained tokens*, ja se vaihdetaan Workerin `GITHUB_TOKEN`-salaisuudeksi.
- **Vianetsintä:**
  - `https://kiekko-live.huikariville.workers.dev/check` kertoo, ovatko Workerin asetukset ja token kunnossa.
  - Datapäivityksen virheet näkyvät GitHubin Actions-välilehdellä ja `data.json`-tiedoston kentässä `errors`.
  - Jos julkaisu kaatuu GitHubin tilapäiseen häiriöön, aja päivitys uudelleen: *Actions → Päivitä kiekkodata → Run workflow*.

## Rajoitukset

- NHL:n ja Liigan rajapinnat ovat samoja, joita nhl.com ja liiga.fi käyttävät. Niillä ei ole virallista dokumentaatiota, joten ne voivat muuttua ilman ennakkovaroitusta.
- Liigan avoimessa datassa ei ole maalivahtien tilastoja eikä laukausmääriä.
- NHL:n avoimessa datassa ei ole maaliodottamaa (xG). Maalivahdeille näytetään sen tilalla GSAA, eli torjunnat yli liigan keskitason.
- Cloudflaren ilmainen Worker sallii 100 000 kutsua vuorokaudessa. Jos raja ylittyy, live-päivitykset lakkaavat loppupäiväksi, mutta muu sovellus toimii.
