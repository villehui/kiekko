# Live-seuranta, täsmälliset päivitykset ja kävijäseuranta – käyttöönotto

Vie noin 20–30 minuuttia. Tee kohdat järjestyksessä.

## 1. GitHub-tunnus (jotta Cloudflare voi käynnistää päivitykset)

1. GitHubissa: oikean yläkulman profiilikuva → **Settings** → vasemmasta alalaidasta **Developer settings**.
2. **Personal access tokens → Fine-grained tokens → Generate new token**.
3. Täytä:
   - **Token name:** `kiekko-ajastin`
   - **Expiration:** pisin tarjolla oleva aika. Merkitse kalenteriin, milloin tunnus vanhenee, koska se pitää silloin uusia.
   - **Repository access:** *Only select repositories* → valitse **kiekko**.
   - **Permissions → Repository permissions → Actions:** *Read and write*. Muihin oikeuksiin ei tarvitse koskea.
4. Paina **Generate token** ja kopioi tunnus talteen. GitHub näyttää sen vain kerran.

Tällä tunnuksella voi vain käynnistää kiekko-repon päivitysajoja. Se ei pääse muihin repoihisi eikä voi muuttaa tiedostoja.

## 2. Cloudflare Worker

1. Luo ilmainen tili osoitteessa https://dash.cloudflare.com.
2. Valitse **Workers & Pages → Create → Create Worker** (pohjaksi *Hello World*), anna nimeksi `kiekko-live` ja paina **Deploy**.
3. Valitse **Edit code**, poista kaikki valmis koodi ja liitä tilalle tiedoston `cloudflare/worker.js` koko sisältö. Paina **Deploy**.
4. Valitse Workerin **Settings → Variables and Secrets → Add**:
   - Type **Secret**, nimi `GITHUB_TOKEN`, arvoksi kohdan 1 tunnus.
   - Type **Text**, nimi `GITHUB_REPO`, arvoksi `villehui/kiekko`.
   - Paina **Deploy**.
5. Valitse **Settings → Trigger events** (tai *Triggers*) → **Add → Cron Triggers** ja kirjoita `*/5 * * * *` (5 minuutin välein). Tallenna.
   Worker herää 5 minuutin välein, mutta käynnistää päivityksen vain klo 6.35, 9.20, 16.10 ja 21.55 Suomen aikaa.
6. Kopioi Workerin osoite, joka on muotoa `https://kiekko-live.JOTAIN.workers.dev`. Lisää osoitteen perään `/status` ja avaa se selaimessa. Jos näet tekstin `"ok":true`, Worker toimii.

## 3. Kävijäseuranta (Cloudflare Web Analytics)

1. Valitse Cloudflaressa **Analytics & Logs → Web Analytics → Add a site**.
2. Kirjoita hostnameksi `villehui.github.io`.
3. Cloudflare näyttää koodinpätkän, jossa on kohta `"token": "abc123..."`. Kopioi pelkkä token, eli lainausmerkkien välissä oleva merkkijono.

## 4. Uudet tiedostot GitHubiin

1. Valitse repon etusivulla **Add file → Upload files** ja raahaa sinne nämä:
   `index.html`, `asetukset.js`, `README.md`, `OHJE-LIVE.md` ja kansio `cloudflare`.
   Paina **Commit changes**. Vanhat tiedostot korvautuvat uusilla.
2. Päivitä myös päivitystyön tiedosto: avaa reposta `.github/workflows/paivita.yml`, paina kynä-ikonia, poista vanha sisältö ja liitä tilalle zipin `paivita.yml`-tiedoston sisältö. Paina **Commit changes**.
3. Avaa reposta `asetukset.js`, paina kynä-ikonia ja täytä:
   ```js
   liveApi: 'https://kiekko-live.JOTAIN.workers.dev',
   analyticsToken: 'KOHDAN-3-TOKEN',
   ```
   Paina **Commit changes**. Sivu julkaistaan automaattisesti noin minuutissa.

## 5. Tarkista

- Sivun yläkulmassa lukee nyt muun muassa *seuraava klo …*.
- Kun peli on käynnissä ja sovellus auki, yläkulmassa näkyy punainen **● Live päällä**, ja tilanne päivittyy noin 30 sekunnin välein.
- Seuraavan täsmällisen päivityksen jälkeen GitHubin Actions-välilehdellä näkyy ajo, jonka tyyppi on *workflow_dispatch*. Sen on käynnistänyt Worker.
- Kävijämäärät näet Cloudflaressa kohdasta **Analytics & Logs → Web Analytics**. Ensimmäiset luvut näkyvät noin vuorokauden kuluttua.

GitHubin oma ajastus on yhä mukana varalla (noin klo 6.50, 9.40, 16.30 ja 22.15), jos Worker jostain syystä ei toimisi.
