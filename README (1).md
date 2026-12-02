# Event Manager v2.0 – nasazení

Jeden soubor `worker.js` se nasadí **dvakrát** jako dva Workery se stejnou D1 databází:

| Worker | MODE | Co dělá | Přihlášení |
|---|---|---|---|
| `event-admin` | `admin` | Admin pro správce a vedoucí | 4místný kód (jen správce a vedoucí) |
| `event-team` | `team` | Team pro členy (telefon) | 4místný kód |

Každý člověk má jeden kód, platí v Admin i Team. Stránky jsou uvnitř `worker.js`, tabulky v D1 se založí samy.
Cloudflare Access ani další proměnné nejsou potřeba.

## Postup (nejdřív test: `event-manager-test`, `event-admin-test`, `event-team-test`)

1. **D1** → Create → `event-manager-test`.
2. **Workers & Pages → Create → Worker** (Hello World) → při zadání názvu pole nejdřív celé vymažte → `event-admin-test` → Deploy → **Edit code** → vložit celý `worker.js` → Deploy.
3. **Bindings → Add binding → D1 database**: Variable name `DB`, databáze `event-manager-test`.
4. **Settings → Variables and Secrets**: `MODE` = `admin` (Text) → Deploy.
5. Otevřete adresu Workeru → **První nastavení** → zadejte jméno → zobrazí se váš kód. Zapište si ho (je i v Nastavení).
6. Druhý Worker `event-team-test`: stejný `worker.js`, binding `DB` na **stejnou** databázi, `MODE` = `team`.

Kontrola: `/api/v1/status` vrátí `{"ok":true,"mode":"admin","version":"2.0"}` (resp. `"team"`).

## Práce v aplikaci
1. **Projekty → + Nový** → vlevo vyberte projekt.
2. **Tým a oprávnění**: **+ Nový člověk** (účet + kód, rovnou v týmu) nebo **Přidat do týmu**. Vedoucímu nastavte úroveň Čtení / Editace / Plná – do Adminu se pak přihlásí svým kódem.
3. **Správa** → bloky a úkoly (detaily po najetí myší, na dotyku klepnutím na text).
4. **Publikovat**. Do té doby Team nic nevidí.

Team: rozbalovací menu Projekt / Blok (červené číslo = neakceptované úkoly), info bloku, úkoly s **A / ! / ✓** – druhé klepnutí značku po potvrzení odstraní. Team i Admin se samy aktualizují (Team do ~15 s po publikaci).

Admin – Správa: splněný úkol zeleně přeškrtnutý; pod úkolem tečky = lidé, kteří ho vidí (oranžová = neakceptoval, zelená = akceptoval); červený ! = viděl, ale neakceptoval.

## Aktualizace
Edit code → vložit nový `worker.js` → Deploy, **u obou** Workerů. Databáze zůstává.

## Zapomenutý kód správce
D1 → databáze → **Console**: `SELECT display_name, access_code FROM users WHERE is_admin = 1;`

## Přechod z dřívějšího nastavení
Pokud jste u Admin Workeru zapnuli Cloudflare Access nebo zadali proměnné `ADMIN_EMAIL`, `ACCESS_*`, můžete je smazat – v1.7 je nepoužívá.

## Limity
10 aktivních projektů, 500 úkolů v projektu, po 10 chybných kódech z jedné IP pauza 15 minut. Archivace = stažený JSON + TXT (bez kopie na serveru); export neobsahuje kódy.
