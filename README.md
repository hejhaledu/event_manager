# Event Manager

Zdroj: `src/` (worker.js, admin.html, team.html, common.css, common.js). Sestavení: `python3 build.py` → `dist/worker.js` (stránky a písmo Inter vložené dovnitř).
Testy: `node test/api.test.mjs` (API nad lokální D1 v node:sqlite), `node test/devserver.mjs` (Admin :8787, Team :8788 s ukázkovými daty) + `python3 test/ui_shots.py`, `python3 test/ui_flow.py` (Playwright).
Nasazení: `dist/README.md`. Specifikace: `docs/`.
