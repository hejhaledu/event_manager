# Artimo Event Manager v1.6 – nasazení

Jeden soubor `worker.js` se nasadí **dvakrát** jako dva Workery se stejnou D1 databází:

| Worker | MODE | Co dělá | Přihlášení |
|---|---|---|---|
| `event-admin` | `admin` | Admin pro správce a vedoucí | Cloudflare Access (kód na e-mail) |
| `event-team` | `team` | Team pro členy (telefon) | čtyřmístný kód |

Stránky jsou přímo uvnitř `worker.js`, GitHub Pages ani vlastní doména nejsou potřeba. Tabulky v D1 se založí samy při prvním požadavku.
Soubory `admin_v1.6.html` a `team_v1.6.html` jsou jen pro kontrolu – nasazují se uvnitř `worker.js`.

## 1. Testovací prostředí (nejdřív)

Celý postup níže proveďte nejdřív s názvy `event-admin-test`, `event-team-test` a databází `event-manager-test`. Produkci nasaďte až po vyzkoušení. Každá nová verze jde také nejdřív na test.

## 2. Databáze

Cloudflare → **Storage & Databases → D1 → Create** → název `event-manager`.

## 3. Worker Admin

1. **Workers & Pages → Create → Worker** → název `event-admin` → Deploy.
2. **Edit code** → smazat obsah → vložit celý `worker.js` → **Deploy**.
3. **Settings → Bindings → Add → D1 database**: Variable name `DB`, databáze `event-manager`.
4. **Settings → Variables and Secrets** (typ Text):
   - `MODE` = `admin`
   - `ADMIN_EMAIL` = váš e-mail (první přihlášení s ním založí hlavního správce)
5. **Settings → Domains & Routes → workers.dev → Enable Cloudflare Access**.
   Zobrazí se **audience tag (AUD)** a **JWKs URL** ve tvaru `https://<tým>.cloudflareaccess.com/cdn-cgi/access/certs`. Doplňte proměnné:
   - `ACCESS_AUD` = audience tag
   - `ACCESS_TEAM_DOMAIN` = `<tým>.cloudflareaccess.com` (bez https a bez /cdn-cgi…)
6. **Manage Cloudflare Access** → v politice (`event-admin - Production`) povolte e-maily: svůj a e-maily všech vedoucích projektů. Délku relace nastavte např. na 1 měsíc, aby se vedoucí nemuseli přihlašovat často.
7. Otevřete adresu Workeru → přihlášení kódem z e-mailu → Event Manager.

Kontrola: `https://event-admin.<subdoména>.workers.dev/api/v1/status` vrátí `{"ok":true,"mode":"admin","version":"1.6"}`.

## 4. Worker Team

1. Nový Worker `event-team` → vložit **stejný** `worker.js` → Deploy.
2. Binding `DB` na **stejnou** databázi `event-manager`.
3. Proměnná `MODE` = `team`.
4. Cloudflare Access na tomto Workeru **nezapínat**.

Kontrola: `/api/v1/status` vrátí `"mode":"team"`. Adresu Team pošlete členům týmu; na telefonu si ji mohou uložit na plochu.

## 5. První kroky v aplikaci

Admin má záložky **Projekty**, **Správa** a **Nastavení** (Nastavení vidí jen správce; vedoucí mají log v patičce).

1. **Projekty → + Nový** → vyberte projekt vlevo.
2. **Tým a oprávnění**: **+ Nový člověk** (založí účet, ukáže kód a rovnou přidá do týmu) nebo **Přidat do týmu** (vyhledání existujícího). U vedoucích nastavte úroveň Čtení / Editace / Plná – vedoucí musí mít e-mail (ozubené kolo u člověka) povolený i v Cloudflare Access.
   U každého člověka je vidět kód, kdy naposledy otevřel Team, kdy se přihlásil kódem a zda má aktuální verzi.
3. **Správa** → nahoře vyberte projekt (detaily úkolů a bloků se ukážou po najetí myší, na dotyku po klepnutí na text) → **+ Nový blok** (instrukce, interní poznámky, členové) → úkoly. Týmový úkol se přiřadí všem členům bloku.
4. **Publikovat projekt** (nebo **Publikovat vše**). Do té doby Team nic nevidí.

Team: nahoře přepínač Projekt a Blok (červené číslo = neakceptované úkoly), pod tím informace bloku a úkoly s tlačítky **A** (akceptuji), **!** (mám problém), **✓** (splněno). ! a ✓ se odešlou po 4 s, do té doby jdou vrátit.

## Aktualizace na novou verzi

Edit code → vložit nový `worker.js` → Deploy, **u obou** Workerů. Databáze zůstává.

## Proměnné

| Proměnná | Admin | Team | Poznámka |
|---|---|---|---|
| `DB` (binding D1) | ano | ano | stejná databáze |
| `MODE` | `admin` | `team` | |
| `ADMIN_EMAIL` | ano | – | jen pro první založení správce |
| `ACCESS_AUD` | ano | – | z nastavení Access |
| `ACCESS_TEAM_DOMAIN` | ano | – | `<tým>.cloudflareaccess.com` |

## Limity a pravidla v1.6

- nejvýše 10 aktivních projektů, 500 úkolů v projektu,
- Team: po 10 chybných kódech z jedné IP adresy pauza 15 minut,
- archivace = stažený JSON + TXT, na serveru nezůstane kopie,
- export neobsahuje kódy ani e-maily.

Bezplatný tarif Cloudflare Access (Zero Trust) pro malý počet uživatelů je před ostrým provozem potřeba ověřit v nastavení účtu.

## Wrangler (volitelně)

Místo ručního vkládání lze použít `wrangler.toml` z balíčku: doplňte `database_id` a spusťte `npx wrangler deploy --env admin` a `npx wrangler deploy --env team`. Access se pak zapíná stejně v nastavení Workeru.
