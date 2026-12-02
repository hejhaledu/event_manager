// API testy podle akceptačních kritérií (kap. 12 specifikace V1.1)
import { makeEnv, clients } from "./harness.mjs";
import worker from "../build/worker.mjs";

let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) pass++; else { fail++; console.log("FAIL:", name, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""); } };
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), name, { got: a, want: b });

const env = await makeEnv();
const { admin, team, call } = clients(worker, env);

// --- status, Access
let r = await call(env.adminEnv, "GET", "/api/v1/status");
eq(r.data.mode, "admin", "status admin");
r = await call(env.adminEnv, "GET", "/api/v1/admin/me");
eq(r.status, 401, "admin bez přihlášení");
r = await call(env.teamEnv, "GET", "/api/v1/admin/me");
eq(r.status, 404, "team worker nemá admin API");
r = await call(env.adminEnv, "GET", "/api/v1/admin/setup-status");
eq(r.data.needs_setup, true, "první nastavení potřeba");

const A = admin(null);
r = await A.post("/setup", { display_name: "Martin" });
ok(r.status === 200 && /^\d{4}$/.test(r.data.access_code), "první nastavení založí správce a vrátí kód");
const adminCode = r.data.access_code;
r = await A.get("/me");
eq([r.status, r.data.is_admin], [200, true], "správce přihlášen po nastavení");
r = await admin(null).post("/setup", { display_name: "Útočník" });
eq(r.status, 409, "druhé nastavení odmítnuto");
const A2 = admin(adminCode); r = await A2.login();
eq(r.status, 200, "přihlášení správce kódem");
r = await admin("0000" === adminCode ? "0001" : "0000").login();
eq(r.status, 401, "neplatný kód do Adminu");

// --- lidé
const mk = async (name, email) => (await A.post("/users", { display_name: name, email })).data.user;
const pavel = await mk("Pavel"), jana = await mk("Jana"), eva = await mk("Eva"), petr = await mk("Petr"), lucie = await mk("Lucie", "lucie@example.cz"), ondra = await mk("Ondra", "ondra@example.cz");
ok(/^\d{4}$/.test(pavel.access_code), "kód 4 číslice");

r = await A.patch("/users/" + (await A.get("/me")).data.user.id, { active: false });
eq(r.status, 400, "nelze deaktivovat sebe");

// --- projekty a limit
const pA = (await A.post("/projects", { name: "Ples" })).data.id;
const pB = (await A.post("/projects", { name: "Projektový den" })).data.id;
let proj = (await A.get("/projects/" + pA)).data;
let base = proj.project.draft_revision;
eq([proj.project.dirty, proj.level], [true, "admin"], "nový projekt nepublikovaný");

const setBase = (x) => { if (x && x.draft_revision) base = x.draft_revision; return x; };
r = await A.put(`/projects/${pA}/members`, { base, members: [
  { user_id: pavel.id, is_team_member: true }, { user_id: jana.id, is_team_member: true }, { user_id: eva.id, is_team_member: true },
  { user_id: petr.id, is_team_member: true }, { user_id: ondra.id, is_team_member: true },
  { user_id: lucie.id, is_team_member: false, manager_level: "edit" } ] });
setBase(r.data); eq(r.status, 200, "nastavení týmu");
r = await A.post(`/projects/${pA}/blocks`, { base, name: "Šatna", team_instructions: "Příchod 17:00", admin_notes: "Klíče u Dany" });
setBase(r.data); const b1 = r.data.id;
r = await A.post(`/projects/${pA}/blocks`, { base, name: "Bar" }); setBase(r.data); const b2 = r.data.id;
r = await A.put(`/blocks/${b1}/members`, { base, user_ids: [pavel.id, jana.id, eva.id, petr.id, ondra.id] }); setBase(r.data);
eq(r.status, 200, "členové bloku");
r = await A.put(`/blocks/${b2}/members`, { base, user_ids: [lucie.id] });
eq(r.status, 400, "člen bloku mimo tým");
r = await A.post(`/blocks/${b1}/tasks`, { base, content: "Rozdat čísla", user_ids: [pavel.id, jana.id, eva.id, petr.id, ondra.id], due_at: "2026-12-20T17:30" });
setBase(r.data); const t1 = r.data.id;
r = await A.post(`/blocks/${b1}/tasks`, { base, content: "Zkontrolovat klíče", visibility: "admin" }); setBase(r.data); const tInt = r.data.id;
r = await A.post(`/blocks/${b1}/tasks`, { base, content: "Uklidit", user_ids: [pavel.id] }); setBase(r.data); const t3 = r.data.id;
r = await A.post(`/blocks/${b1}/tasks`, { base, content: "x", due_at: "20.12." });
eq(r.status, 400, "neplatný termín");
r = await A.post(`/blocks/${b1}/tasks`, { base: base - 1, content: "konflikt" });
eq([r.status, r.data.draft_revision], [409, base], "souběžná editace → 409");

// --- Team před publikací
const P = team("2.2.2.2");
r = await P.login("abcd"); eq(r.status, 401, "neplatný kód");
r = await P.login(pavel.access_code); eq(r.status, 200, "login Pavel");
r = await P.get("/data");
eq(r.data.projects.length, 0, "nepublikovaný projekt není v Team");

// --- vedoucí Lucie (Editace)
r = await admin(pavel.access_code).login(); eq(r.status, 403, "člen bez role se do Adminu nepřihlásí");
r = await P.get("/data"); eq(r.status, 200, "Team relace funguje dál");
const L = admin(lucie.access_code); r = await L.login(); eq(r.status, 200, "vedoucí přihlášen kódem");
r = await L.get("/projects");
eq(r.data.projects.map((p) => p.id), [pA], "vedoucí vidí jen svěřený projekt");
r = await L.get("/projects/" + pB);
eq(r.status, 404, "vedoucí nevidí projekt B");
r = await L.get("/projects/" + pA);
ok(r.data.blocks.find((b) => b.id === b1).admin_notes === "Klíče u Dany" && r.data.tasks.some((t) => t.id === tInt), "vedoucí vidí interní obsah");
r = await L.post(`/blocks/${b1}/tasks`, { base, content: "Lucčin úkol", user_ids: [pavel.id] });
setBase(r.data); eq(r.status, 200, "Editace: založení úkolu"); const tL = r.data.id;
r = await L.del(`/tasks/${tL}?base=${base}`); setBase(r.data); eq(r.status, 200, "Editace: smazání úkolu");
r = await L.del(`/blocks/${b2}?base=${base}`); eq(r.status, 403, "Editace: smazání bloku → 403");
r = await L.post(`/projects/${pA}/publish`); eq(r.status, 403, "Editace: publikace → 403");
r = await L.put(`/projects/${pA}/members`, { base, members: [] }); eq(r.status, 403, "Editace: tým → 403");
r = await L.post("/projects", { name: "X" }); eq(r.status, 403, "vedoucí nezakládá projekty");
r = await L.get("/users"); ok(r.status === 200 && r.data.users[0].access_code === undefined, "vedoucí nevidí kódy");

// snížení úrovně – okamžitě
r = await A.put(`/projects/${pA}/members`, { base, members: [
  ...["pavel", "jana", "eva", "petr", "ondra"].map((n) => ({ user_id: { pavel, jana, eva, petr, ondra }[n].id, is_team_member: true, manager_level: n === "ondra" ? "full" : null })),
  { user_id: lucie.id, is_team_member: false, manager_level: "read" } ] });
setBase(r.data);
r = await L.post(`/blocks/${b1}/tasks`, { base, content: "nesmí" });
eq(r.status, 403, "po snížení na Čtení další požadavek odmítnut");

// --- publikace (vedoucí s plnou správou Ondra)
const O = admin(ondra.access_code); await O.login();
r = await O.post(`/projects/${pA}/publish`); eq(r.status, 200, "Plná správa: publikace vlastního");
r = await O.post(`/projects/${pB}/publish`); eq(r.status, 404, "publikace cizího projektu");
proj = (await A.get("/projects/" + pA)).data; base = proj.project.draft_revision;
eq(proj.project.dirty, false, "po publikaci zelená");

// --- Team data
r = await P.get("/data");
let pd = r.data.projects[0];
ok(pd && pd.blocks.length === 1 && pd.blocks[0].team_instructions === "Příchod 17:00", "Team vidí blok a instrukce");
ok(!JSON.stringify(r.data).includes("Klíče") && !JSON.stringify(r.data).includes("Zkontrolovat"), "Team nedostane interní obsah");
eq(pd.blocks[0].tasks.map((t) => t.id).sort(), [t1, t3].sort(), "Team vidí jen přiřazené úkoly");
eq(pd.blocks[0].tasks.find((t) => t.id === t1).assignees.length, 5, "jména přiřazených");
eq(pd.blocks[0].tasks.find((t) => t.id === t1).due_at, "2026-12-20T17:30", "termín v Team");

const J = team("3.3.3.3"); await J.login(jana.access_code);
r = await J.get("/data");
eq(r.data.projects[0].blocks[0].tasks.map((t) => t.id), [t1], "Jana nevidí Pavlův úkol");
r = await J.post(`/tasks/${t3}/complete`, { project_id: pA, content_revision: 1 });
eq(r.status, 404, "člen bez přiřazení nesplní cizí úkol přes API");

// pracovní úprava se v Team neprojeví
r = await A.patch(`/tasks/${t1}`, { base, content: "Rozdat čísla a programy" }); setBase(r.data);
r = await P.get("/data");
eq(r.data.projects[0].blocks[0].tasks.find((t) => t.id === t1).content, "Rozdat čísla", "Team vidí původní text do publikace");
r = await A.post(`/projects/${pA}/publish`); base = (await A.get("/projects/" + pA)).data.project.draft_revision;

// potvrzení 2 z 5
r = await P.post(`/tasks/${t1}/ack`, { project_id: pA, content_revision: 1 });
eq(r.status, 409, "potvrzení staré revize odmítnuto");
r = await P.post(`/tasks/${t1}/ack`, { project_id: pA, content_revision: 2 }); eq(r.data.task.acked, true, "Pavel potvrdil");
r = await P.post(`/tasks/${t1}/ack`, { project_id: pA, content_revision: 2 }); eq(r.status, 200, "duplicitní potvrzení OK");
r = await J.post(`/projects/${pA}/ack-all`); eq(r.data.acked, 1, "Jana potvrdila vše");
proj = (await A.get("/projects/" + pA)).data;
const acked = (tid) => { const rev = proj.published[tid].content_revision; return proj.acks.filter((a) => a.task_id === tid && a.content_revision === rev).length; };
eq(acked(t1), 2, "přehled 2/5");

// problém a splnění
r = await J.post(`/tasks/${t1}/problem`, { project_id: pA, content_revision: 2 });
ok(r.data.task.problem_at, "problém nahlášen");
r = await P.post(`/tasks/${t1}/complete`, { project_id: pA, content_revision: 2 });
ok(r.data.task.completed_at && !r.data.task.problem_at, "splnění uzavře problém");
r = await J.get("/data");
const jt = r.data.projects[0].blocks[0].tasks[0];
ok(jt.completed_at && jt.completed_by === "Pavel", "splnění společné pro všechny");
r = await J.post(`/tasks/${t1}/problem`, { project_id: pA, content_revision: 2 }); eq(r.status, 409, "problém u splněného odmítnut");

// souběžné splnění a publikace
r = await A.patch(`/blocks/${b1}`, { base, team_instructions: "Příchod 16:45" }); setBase(r.data);
r = await P.post(`/tasks/${t3}/complete`, { project_id: pA, content_revision: 1 });
r = await A.post(`/projects/${pA}/publish`);
r = await P.get("/data");
ok(r.data.projects[0].blocks[0].tasks.find((t) => t.id === t3).completed_at, "splnění se publikací neztratí");
base = (await A.get("/projects/" + pA)).data.project.draft_revision;

// úprava textu splněného úkolu
r = await A.patch(`/tasks/${t1}`, { base, content: "Rozdat čísla, programy a mapky" }); setBase(r.data);
r = await A.patch(`/tasks/${t1}`, { base, due_at: "2026-12-20T17:00" }); setBase(r.data);
await A.post(`/projects/${pA}/publish`); base = (await A.get("/projects/" + pA)).data.project.draft_revision;
r = await P.get("/data");
let pt = r.data.projects[0].blocks[0].tasks.find((t) => t.id === t1);
ok(!pt.acked && pt.completed_at, "upravený text: nepotvrzený, splnění zůstává");
proj = (await A.get("/projects/" + pA)).data;
eq(acked(t1), 0, "staré potvrzení neplatí");
// změna termínu potvrzení neruší
await P.post(`/tasks/${t1}/ack`, { project_id: pA, content_revision: 3 });
r = await A.patch(`/tasks/${t1}`, { base, due_at: "2026-12-20T16:30" }); setBase(r.data);
await A.post(`/projects/${pA}/publish`); base = (await A.get("/projects/" + pA)).data.project.draft_revision;
pt = (await P.get("/data")).data.projects[0].blocks[0].tasks.find((t) => t.id === t1);
ok(pt.acked && pt.due_at === "2026-12-20T16:30", "změna termínu nezruší potvrzení");

// v2.0: odstranění vlastních reakcí z Team
{
  const v1 = (await P.get("/version")).data.v;
  r = await P.post(`/tasks/${t1}/unack`, { project_id: pA });
  eq(r.data.task.acked, false, "Team: odstranění akceptace");
  r = await P.post(`/tasks/${t1}/uncomplete`, { project_id: pA });
  ok(!r.data.task.completed_at, "Team: odstranění splnění");
  const v2 = (await P.get("/version")).data.v;
  ok(v1 !== v2, "verze se změní po změně stavu");
  r = await P.post(`/tasks/${t1}/problem`, { project_id: pA, content_revision: 3 });
  ok(r.data.task.problem_at, "Team: problém znovu");
  r = await P.post(`/tasks/${t1}/unproblem`, { project_id: pA });
  ok(!r.data.task.problem_at, "Team: odstranění problému");
  r = await J.post(`/tasks/${t3}/uncomplete`, { project_id: pA });
  eq(r.status, 404, "Team: nelze rušit cizí nepřiřazený úkol");
  await P.post(`/tasks/${t1}/complete`, { project_id: pA, content_revision: 3 });
}
{
  const pj = (await A.get("/projects/" + pA)).data;
  ok(Number.isInteger(pj.published[t1].published_in) && pj.published[t1].published_in <= pj.project.published_revision, "published_in u úkolu");
}
// reopen / resolve správcem
r = await A.post(`/tasks/${t1}/reopen`); ok(!r.data.status.completed_at, "znovuotevření");

// přehled otevření
proj = (await A.get("/projects/" + pA)).data;
const seen = proj.views.filter((v) => v.seen_revision === proj.project.published_revision).map((v) => v.user_id);
ok(seen.includes(pavel.id) && !seen.includes(eva.id), "přehled otevření");
const pm = proj.members.find((m) => m.user_id === pavel.id), em = proj.members.find((m) => m.user_id === eva.id);
ok(pm.last_seen_at && pm.last_login_at && !em.last_seen_at && !em.last_login_at, "aktivita: naposledy otevřel / přihlásil");
ok(!JSON.stringify((await A.get(`/projects/${pA}/export`)).data.json).includes("last_seen"), "export bez aktivity");
await A.post(`/projects/${pA}/publish`);

// publikace vedoucího A nezveřejní B
r = await A.post(`/projects/${pB}/blocks`, { base: 1, name: "Rozpracováno" });
await A.put(`/projects/${pA}/members`, { base, members: proj.members.map((m) => ({ user_id: m.user_id, is_team_member: !!m.is_team_member, manager_level: m.manager_level })) });
await O.post(`/projects/${pA}/publish`);
r = await A.get("/projects");
eq(r.data.projects.find((p) => p.id === pB).dirty, true, "publikace vedoucího A nezveřejní B");

// smazání úkolu
base = (await A.get("/projects/" + pA)).data.project.draft_revision;
r = await A.del(`/tasks/${t3}?base=${base}`); setBase(r.data);
r = await P.get("/data");
ok(r.data.projects[0].blocks[0].tasks.some((t) => t.id === t3), "smazaný úkol vidět do publikace");
r = await P.post(`/tasks/${t3}/ack`, { project_id: pA, content_revision: 1 }); eq(r.status, 200, "reakce na smazaný ještě publikovaný úkol");
await A.post(`/projects/${pA}/publish`);
r = await P.get("/data");
ok(!r.data.projects[0].blocks[0].tasks.some((t) => t.id === t3), "po publikaci smazaný úkol zmizí");
const left = await env.db.prepare("SELECT COUNT(*) AS c FROM task_acks WHERE task_id = ?").bind(t3).first();
eq(left.c, 0, "reakce smazaného úkolu odstraněny");

// pořadí
base = (await A.get("/projects/" + pA)).data.project.draft_revision;
r = await A.put("/order", { type: "blocks", parent_id: pA, ids: [b2, b1], base }); setBase(r.data);
eq((await A.get("/projects/" + pA)).data.blocks.map((b) => b.id), [b2, b1], "pořadí bloků");

// odebrání z týmu odstraní nižší přiřazení
proj = (await A.get("/projects/" + pA)).data; base = proj.project.draft_revision;
r = await A.put(`/projects/${pA}/members`, { base, members: proj.members.filter((m) => m.user_id !== eva.id).map((m) => ({ user_id: m.user_id, is_team_member: !!m.is_team_member, manager_level: m.manager_level })) });
setBase(r.data);
proj = (await A.get("/projects/" + pA)).data;
ok(!proj.blocks.find((b) => b.id === b1).members.includes(eva.id) && !proj.tasks.find((t) => t.id === t1).members.includes(eva.id), "kaskáda odebrání z týmu");
await A.post(`/projects/${pA}/publish`);

// změna kódu zneplatní relaci
r = await A.post(`/users/${jana.id}/code`);
const newJ = r.data.access_code;
r = await J.get("/data"); eq(r.status, 401, "změna kódu zneplatní relaci");
await J.login(newJ); r = await J.get("/data"); eq(r.status, 200, "nový kód funguje");
r = await A.patch(`/users/${jana.id}`, { active: false });
r = await J.get("/data"); eq(r.status, 401, "deaktivace okamžitě");
await A.patch(`/users/${jana.id}`, { active: true });

// limit pokusů
const X = team("9.9.9.9");
for (let i = 0; i < 10; i++) await X.login("0000" === pavel.access_code ? "0001" : "0000");
r = await X.login(pavel.access_code); eq(r.status, 429, "11. pokus z IP zablokován");

// export, archivace, import
r = await A.get(`/projects/${pA}/export`);
const ex = r.data;
ok(ex.json.app === "artimo-event-manager" && ex.txt.includes("BLOK: Šatna"), "export JSON + TXT");
const exStr = JSON.stringify(ex.json);
ok(!exStr.includes("access_code") && !exStr.includes("lucie@example.cz"), "export bez kódů a e-mailů");
r = await L.get(`/projects/${pA}/export`); eq(r.status, 403, "export jen správce");
await P.post(`/tasks/${t1}/ack`, { project_id: pA, content_revision: 3 }).catch(() => {});
await P.post(`/tasks/${t1}/complete`, { project_id: pA, content_revision: 3 });
r = await A.post(`/projects/${pA}/archive`, { confirm: true, fingerprint: ex.fingerprint });
eq(r.status, 409, "archivace po změně reakcí odmítnuta");
const ex2 = (await A.get(`/projects/${pA}/export`)).data;
r = await A.post(`/projects/${pA}/archive`, { confirm: true, fingerprint: ex2.fingerprint });
eq(r.status, 200, "archivace");
r = await P.get("/data"); eq(r.data.projects.length, 0, "archivovaný projekt zmizí z Team");
r = await A.post("/projects/import", { data: ex2.json });
eq(r.status, 200, "import");
proj = (await A.get("/projects/" + pA)).data;
ok(proj.project.published_revision === 0 && proj.blocks.map((b) => b.id).join() === [b2, b1].join(), "import: pořadí, nepublikovaný");
ok(proj.tasks.find((t) => t.id === t1).due_at === "2026-12-20T16:30" && proj.status.some((s) => s.task_id === t1 && s.completed_at), "import: termín a stav");
ok(proj.members.every((m) => !m.manager_level), "import: vedoucí bez výslovného potvrzení neobnoveni");
r = await A.post("/projects/import", { data: ex2.json }); eq(r.status, 409, "import duplicitního ID");
const bad = JSON.parse(JSON.stringify(ex2.json)); bad.project.id = "p_jiny"; bad.blocks = []; bad.members.push({ user_id: "u_neni", display_name: "Duch", is_team_member: true });
r = await A.post("/projects/import", { data: bad });
ok(r.status === 400 && r.data.missing && r.data.missing[0].display_name === "Duch", "import: chybějící uživatel");

// limit 10
for (let i = 0; i < 8; i++) await A.post("/projects", { name: "P" + i });
r = await A.post("/projects", { name: "jedenáctý" }); eq(r.status, 409, "11. projekt odmítnut");
const bad2 = JSON.parse(JSON.stringify(ex2.json)); bad2.project.id = "p_dalsi"; bad2.blocks = [];
r = await A.post("/projects/import", { data: bad2 }); eq(r.status, 409, "11. projekt importem odmítnut");

// mazání bloku plnou správou
const pAfull = (await A.get("/projects/" + pA)).data;
await A.put(`/projects/${pA}/members`, { base: pAfull.project.draft_revision, members: pAfull.members.map((m) => ({ user_id: m.user_id, is_team_member: !!m.is_team_member, manager_level: m.user_id === ondra.id ? "full" : null })) });
base = (await A.get("/projects/" + pA)).data.project.draft_revision;
r = await O.del(`/blocks/${b2}?base=${base}`); eq(r.status, 200, "Plná správa: smazání bloku");

// CSRF / origin
r = await call(env.teamEnv, "POST", "/api/v1/team/login", { code: "1234" }, { origin: "https://zlo.example" });
eq(r.status, 403, "cizí origin odmítnut");

console.log(`\nAPI testy: ${pass} OK, ${fail} chyb`);
process.exit(fail ? 1 : 0);
