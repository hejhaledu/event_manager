// Lokální server: Admin na :8787 (Access hlavička se doplní), Team na :8788. Sdílená D1 (node:sqlite).
import http from "node:http";
import { makeEnv, clients } from "./harness.mjs";
import worker from "../build/worker.mjs";

const env = await makeEnv(process.env.DBFILE || ":memory:");
const EMAIL = process.env.EMAIL || "martin@example.cz";

function serve(port, e, inject) {
  http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    if (inject) {
      const who = (req.headers["x-test-email"]) || (req.headers.cookie || "").match(/testemail=([^;]+)/)?.[1] || EMAIL;
      headers.set("cf-access-jwt-assertion", await env.jwt(decodeURIComponent(who)));
    }
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks);
    const r = await worker.fetch(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers, body }), e);
    const out = {}; r.headers.forEach((v, k) => (out[k] = v));
    res.writeHead(r.status, out);
    res.end(Buffer.from(await r.arrayBuffer()));
  }).listen(port);
}
serve(8787, env.adminEnv, true);
serve(8788, env.teamEnv, false);

// demo data
if (process.env.SEED !== "0") {
  const { admin } = clients(worker, env);
  const A = admin(EMAIL);
  const me = (await A.get("/me")).data.user;
  await A.patch("/users/" + me.id, { display_name: "Martin Hejhal" });
  const ppl = {};
  for (const [n, e] of [["Lucie", "lucie@example.cz"], ["Dana", "dana@example.cz"], ["Pavel"], ["Jana"], ["Eva"], ["Petr"], ["Tereza"], ["Ondřej"], ["Klára"], ["Tomáš"], ["Bára"]])
    ppl[n] = (await A.post("/users", { display_name: n, email: e })).data.user;
  const pid = (await A.post("/projects", { name: "Vánoční ples 2026" })).data.id;
  const p2 = (await A.post("/projects", { name: "Projektový den ZŠ – Robotika" })).data.id;
  let base = 1;
  const nb = (r) => { if (r.data && r.data.draft_revision) base = r.data.draft_revision; return r.data; };
  const team = ["Pavel", "Jana", "Eva", "Petr", "Tereza", "Ondřej", "Klára", "Tomáš", "Bára", "Dana"];
  nb(await A.put(`/projects/${pid}/members`, { base, members: [...team.map((n) => ({ user_id: ppl[n].id, is_team_member: true })), { user_id: ppl.Lucie.id, is_team_member: true, manager_level: "edit" }] }));
  const b1 = nb(await A.post(`/projects/${pid}/blocks`, { base, name: "Šatna a vstup", team_instructions: "Příchod v 17:00 hlavním vchodem.\nČerné oblečení, jmenovka u Dany.", admin_notes: "Klíče od šatny vyzvednout u správce budovy do 16:30." })).id;
  const b2 = nb(await A.post(`/projects/${pid}/blocks`, { base, name: "Bar a občerstvení", team_instructions: "Příchod 16:30, zadní vchod." })).id;
  const b3 = nb(await A.post(`/projects/${pid}/blocks`, { base, name: "Program a hudba" })).id;
  nb(await A.put(`/blocks/${b1}/members`, { base, user_ids: ["Pavel", "Jana", "Eva", "Petr", "Lucie"].map((n) => ppl[n].id) }));
  nb(await A.put(`/blocks/${b2}/members`, { base, user_ids: ["Tereza", "Ondřej", "Klára", "Pavel"].map((n) => ppl[n].id) }));
  nb(await A.put(`/blocks/${b3}/members`, { base, user_ids: ["Tomáš", "Bára", "Dana"].map((n) => ppl[n].id) }));
  const t = async (b, content, who, extra = {}) => nb(await A.post(`/blocks/${b}/tasks`, { base, content, user_ids: who.map((n) => ppl[n].id), ...extra })).id;
  const t1 = await t(b1, "Připravit stůl se vstupenkami a seznamem rezervací", ["Pavel", "Jana", "Eva", "Petr", "Lucie"], { due_at: "2026-12-19T17:15" });
  const t2 = await t(b1, "Rozdat čísla na šatnu a hlídat výdej", ["Pavel", "Jana"]);
  await t(b1, "Ověřit počet prodaných vstupenek s pokladnou", [], { visibility: "admin" });
  const t4 = await t(b2, "Převzít zboží od dodavatele a zkontrolovat dodací list", ["Tereza", "Ondřej"], { due_at: "2026-12-19" });
  await t(b2, "Nachystat kelímky a ubrousky", ["Klára", "Pavel"]);
  await t(b3, "Zkouška zvuku s DJ", ["Tomáš", "Bára"], { due_at: "2026-12-19T18:00" });
  await t(b3, "Připravit soutěžní hudbu na půlnoční překvapení", ["Dana"]);
  await A.post(`/projects/${pid}/publish`);
  base = (await A.get(`/projects/${pid}`)).data.project.draft_revision;
  await t(b3, "Domluvit moderátora na vyhlášení tomboly", [], { visibility: "admin" });
  // reakce
  const { team: T } = clients(worker, env);
  const P = T("5.5.5.5"); await P.login(ppl.Pavel.access_code);
  await P.post(`/tasks/${t1}/ack`, { project_id: pid, content_revision: 1 });
  await P.post(`/tasks/${t2}/complete`, { project_id: pid, content_revision: 1 });
  const J = T("5.5.5.6"); await J.login(ppl.Jana.access_code); await J.get("/data");
  await J.post(`/projects/${pid}/ack-all`);
  const Te = T("5.5.5.7"); await Te.login(ppl.Tereza.access_code);
  await Te.post(`/tasks/${t4}/problem`, { project_id: pid, content_revision: 1 });
  let b = 1;
  const nb2 = (r) => { if (r.data && r.data.draft_revision) b = r.data.draft_revision; return r.data; };
  nb2(await A.put(`/projects/${p2}/members`, { base: b, members: ["Pavel", "Eva"].map((n) => ({ user_id: ppl[n].id, is_team_member: true })) }));
  const pb = nb2(await A.post(`/projects/${p2}/blocks`, { base: b, name: "Stanoviště Arduino" })).id;
  nb2(await A.put(`/blocks/${pb}/members`, { base: b, user_ids: [ppl.Pavel.id, ppl.Eva.id] }));
  nb2(await A.post(`/blocks/${pb}/tasks`, { base: b, content: "Nabít notebooky a připravit 8 sad Arduino Nano", user_ids: [ppl.Pavel.id, ppl.Eva.id], due_at: "2027-01-15T07:45" }));
  await A.post(`/projects/${p2}/publish`);
  console.log(JSON.stringify({ pavel: ppl.Pavel.access_code, jana: ppl.Jana.access_code, tereza: ppl.Tereza.access_code, pid }));
}
console.log("ready");
