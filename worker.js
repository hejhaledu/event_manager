// EventManager Worker, created by Martin Hejhal, 2026, v__VERSION__
// Jeden kód pro dva Workery: env.MODE = "admin" (Admin + /api/v1/admin/*) nebo "team" (Team + /api/v1/team/*).
// Oba Workery mají binding DB na stejnou D1 databázi.

const VERSION = "__VERSION__";
const ADMIN_HTML = __ADMIN_HTML__;
const TEAM_HTML = __TEAM_HTML__;

const LIMITS = {
  activeProjects: 10,
  tasksPerProject: 500,
  codeLength: 4,
  name: 120,
  content: 1000,
  longText: 5000,
  importBytes: 2 * 1024 * 1024,
  loginFails: 10,
  loginWindowMs: 15 * 60 * 1000,
};
const LEVEL = { read: 1, edit: 2, full: 3, admin: 4 };
const MANAGER_LEVELS = ["read", "edit", "full"];
const COOKIE = "em_s";

// ---------------------------------------------------------------- schéma
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, access_code TEXT NOT NULL UNIQUE,
    email TEXT UNIQUE, is_admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL, last_used_at TEXT NOT NULL, revoked_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0,
    draft_revision INTEGER NOT NULL DEFAULT 1, published_revision INTEGER NOT NULL DEFAULT 0, published_snapshot TEXT,
    published_at TEXT, published_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS project_members (project_id TEXT NOT NULL, user_id TEXT NOT NULL, is_team_member INTEGER NOT NULL DEFAULT 1,
    manager_level TEXT, PRIMARY KEY (project_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS blocks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, team_instructions TEXT NOT NULL DEFAULT '',
    admin_notes TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS block_members (block_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (block_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, block_id TEXT NOT NULL, content TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'team', sort_order INTEGER NOT NULL DEFAULT 0, content_revision INTEGER NOT NULL DEFAULT 1,
    due_at TEXT, deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS task_members (task_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (task_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS task_status (task_id TEXT PRIMARY KEY, completed_by TEXT, completed_at TEXT, problem_by TEXT, problem_at TEXT, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS task_acks (task_id TEXT NOT NULL, user_id TEXT NOT NULL, content_revision INTEGER NOT NULL, acked_at TEXT NOT NULL,
    PRIMARY KEY (task_id, user_id, content_revision))`,
  `CREATE TABLE IF NOT EXISTS project_views (project_id TEXT NOT NULL, user_id TEXT NOT NULL, seen_revision INTEGER NOT NULL, seen_at TEXT NOT NULL,
    PRIMARY KEY (project_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS login_fail (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, first_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS i_sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS i_pm_user ON project_members(user_id)`,
  `CREATE INDEX IF NOT EXISTS i_blocks_project ON blocks(project_id, sort_order)`,
  `CREATE INDEX IF NOT EXISTS i_bm_user ON block_members(user_id)`,
  `CREATE INDEX IF NOT EXISTS i_tasks_block ON tasks(block_id, sort_order)`,
  `CREATE INDEX IF NOT EXISTS i_tasks_project ON tasks(project_id)`,
  `CREATE INDEX IF NOT EXISTS i_tm_user ON task_members(user_id)`,
  `CREATE INDEX IF NOT EXISTS i_acks_user ON task_acks(user_id)`,
];
let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  const cols = (await db.prepare("PRAGMA table_info(users)").all()).results || [];
  const add = async (table, col, def) => {
    const cs = (await db.prepare(`PRAGMA table_info(${table})`).all()).results || [];
    if (!cs.some((c) => c.name === col)) {
      try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`).run(); } catch (e) { if (!/duplicate/i.test(String(e && e.message))) throw e; }
    }
  };
  void cols;
  await add("users", "last_seen_at", "TEXT");
  await add("sessions", "scope", "TEXT NOT NULL DEFAULT 'team'");
  schemaReady = true;
}

// ---------------------------------------------------------------- pomocné
class HttpError extends Error {
  constructor(status, code, message, extra) { super(message || code); this.status = status; this.code = code; this.extra = extra; }
}
const now = () => new Date().toISOString();
function rid(prefix) {
  const a = new Uint8Array(10); crypto.getRandomValues(a);
  return prefix + "_" + Array.from(a, (b) => (b % 36).toString(36)).join("");
}
function randomToken() {
  const a = new Uint8Array(32); crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}
function str(v, max, field, { required = false } = {}) {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw new HttpError(400, "invalid", `Pole ${field} musí být text.`);
  v = v.replace(/\r\n/g, "\n").trim();
  if (required && !v) throw new HttpError(400, "invalid", `Pole ${field} je povinné.`);
  if (v.length > max) throw new HttpError(400, "invalid", `Pole ${field} je delší než ${max} znaků.`);
  return v;
}
function dueAt(v) {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v)) throw new HttpError(400, "invalid", "Termín musí mít tvar RRRR-MM-DD nebo RRRR-MM-DDTHH:MM.");
  return v;
}
function intArg(v, field) {
  if (!Number.isInteger(v)) throw new HttpError(400, "invalid", `Chybí ${field}.`);
  return v;
}
function idList(v, field) {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new HttpError(400, "invalid", `Pole ${field} musí být seznam ID.`);
  return [...new Set(v)];
}
async function all(db, sql, ...args) { return (await db.prepare(sql).bind(...args).all()).results || []; }
async function first(db, sql, ...args) { return await db.prepare(sql).bind(...args).first(); }
const ph = (n) => Array(n).fill("?").join(",");

// Chybu v dávce vyvolá json('conflict') – celá dávka D1 se vrátí zpět.
const GUARD_SQL = "SELECT CASE WHEN draft_revision = ? THEN 1 ELSE json('revision-conflict') END FROM projects WHERE id = ?";
async function runGuarded(db, projectId, base, statements, { bump = true } = {}) {
  const stmts = [db.prepare(GUARD_SQL).bind(base, projectId), ...statements];
  if (bump) stmts.push(db.prepare("UPDATE projects SET draft_revision = draft_revision + 1, updated_at = ? WHERE id = ?").bind(now(), projectId));
  try {
    await db.batch(stmts);
  } catch (e) {
    if (/malformed JSON|revision-conflict/i.test(String(e && e.message))) {
      const p = await first(db, "SELECT draft_revision FROM projects WHERE id = ?", projectId);
      throw new HttpError(409, "conflict", "Projekt mezitím upravil někdo jiný. Načtěte aktuální stav.", { draft_revision: p ? p.draft_revision : null });
    }
    throw e;
  }
  return base + (bump ? 1 : 0);
}

// ---------------------------------------------------------------- přihlášení Admin (stejný 4místný kód jako Team)
const ADMIN_COOKIE = "em_a";
function adminCookie(token, maxAge) {
  return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
async function hasRole(db, user) {
  if (!user || !user.active) return false;
  if (user.is_admin) return true;
  return !!(await first(db, "SELECT 1 AS x FROM project_members WHERE user_id = ? AND manager_level IS NOT NULL", user.id));
}
async function failGuard(db, key) {
  const f = await first(db, "SELECT * FROM login_fail WHERE ip = ?", key);
  const fresh = f && Date.now() - f.first_at < LIMITS.loginWindowMs;
  if (fresh && f.count >= LIMITS.loginFails) throw new HttpError(429, "too_many", "Příliš mnoho pokusů. Zkuste to za 15 minut.");
  return {
    fail: async () => {
      if (fresh) await db.prepare("UPDATE login_fail SET count = count + 1 WHERE ip = ?").bind(key).run();
      else await db.prepare("INSERT INTO login_fail (ip, count, first_at) VALUES (?,1,?) ON CONFLICT(ip) DO UPDATE SET count = 1, first_at = excluded.first_at").bind(key, Date.now()).run();
    },
    clear: async () => { if (f) await db.prepare("DELETE FROM login_fail WHERE ip = ?").bind(key).run(); },
  };
}
async function startSession(db, userId, scope) {
  const token = randomToken(); const t = now();
  await db.prepare("INSERT INTO sessions (id, user_id, token_hash, scope, created_at, last_used_at) VALUES (?,?,?,?,?,?)").bind(rid("s"), userId, await sha256(token), scope, t, t).run();
  return scope === "admin" ? adminCookie(token, 400 * 24 * 3600) : sessionCookie(token, 400 * 24 * 3600);
}
async function adminUser(request, env) {
  const token = getCookie(request, ADMIN_COOKIE);
  if (!token) throw new HttpError(401, "no_session", "Přihlaste se kódem.");
  const row = await first(env.DB, `SELECT s.id AS sid, s.last_used_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.scope = 'admin' AND s.revoked_at IS NULL`, await sha256(token));
  if (!row) throw new HttpError(401, "no_session", "Přihlaste se kódem.");
  if (!(await hasRole(env.DB, row))) throw new HttpError(403, "no_role", "Do Adminu mají přístup jen správce a vedoucí projektů.");
  if (Date.now() - Date.parse(row.last_used_at) > 3600_000) await env.DB.prepare("UPDATE sessions SET last_used_at = ? WHERE id = ?").bind(now(), row.sid).run();
  return row;
}
// veřejné cesty Adminu
async function adminAuthApi(request, env, path, method) {
  const db = env.DB;
  if (path === "/setup-status" && method === "GET") {
    return { needs_setup: !(await first(db, "SELECT id FROM users WHERE is_admin = 1")) };
  }
  if (path === "/setup" && method === "POST") {
    if (await first(db, "SELECT id FROM users WHERE is_admin = 1")) throw new HttpError(409, "exists", "Správce už existuje. Přihlaste se kódem.");
    const body = await readJson(request);
    const t = now(); const id = rid("u"); const code = await newCode(db);
    await db.prepare("INSERT INTO users (id, display_name, access_code, is_admin, active, created_at, updated_at) VALUES (?,?,?,1,1,?,?)")
      .bind(id, str(body.display_name, LIMITS.name, "Jméno", { required: true }), code, t, t).run();
    return new Response(JSON.stringify({ ok: true, access_code: code }), { headers: { "content-type": "application/json", "cache-control": "no-store", "set-cookie": await startSession(db, id, "admin") } });
  }
  if (path === "/login" && method === "POST") {
    const ip = request.headers.get("cf-connecting-ip") || "local";
    const g = await failGuard(db, ip);
    const body = await readJson(request);
    const code = typeof body.code === "string" ? body.code.trim() : "";
    const u = /^\d{4}$/.test(code) ? await first(db, "SELECT * FROM users WHERE access_code = ? AND active = 1", code) : null;
    if (!u) { await g.fail(); throw new HttpError(401, "bad_code", "Neplatný kód."); }
    if (!(await hasRole(db, u))) throw new HttpError(403, "no_role", "Do Adminu mají přístup jen správce a vedoucí projektů.");
    await g.clear();
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "cache-control": "no-store", "set-cookie": await startSession(db, u.id, "admin") } });
  }
  if (path === "/logout" && method === "POST") {
    const token = getCookie(request, ADMIN_COOKIE);
    if (token) await db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").bind(now(), await sha256(token)).run();
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": adminCookie("", 0) } });
  }
  return null;
}

async function levelFor(db, user, projectId) {
  const p = await first(db, "SELECT * FROM projects WHERE id = ?", projectId);
  if (!p) throw new HttpError(404, "not_found", "Projekt neexistuje.");
  if (user.is_admin) return { project: p, level: "admin" };
  const m = await first(db, "SELECT manager_level FROM project_members WHERE project_id = ? AND user_id = ?", projectId, user.id);
  if (!m || !m.manager_level) throw new HttpError(404, "not_found", "Projekt neexistuje.");
  return { project: p, level: m.manager_level };
}
function need(level, min) {
  if (LEVEL[level] < LEVEL[min]) throw new HttpError(403, "forbidden", "Na tuto akci nemáte oprávnění.");
}

// ---------------------------------------------------------------- Team relace
function getCookie(request, name) {
  const c = request.headers.get("cookie") || "";
  for (const part of c.split(";")) { const [k, ...v] = part.trim().split("="); if (k === name) return v.join("="); }
  return null;
}
function sessionCookie(token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
async function teamUser(request, env) {
  const token = getCookie(request, COOKIE);
  if (!token) throw new HttpError(401, "no_session", "Přihlaste se kódem.");
  const h = await sha256(token);
  const row = await first(env.DB, `SELECT s.id AS sid, s.last_used_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.scope = 'team' AND s.revoked_at IS NULL`, h);
  if (!row || !row.active) throw new HttpError(401, "no_session", "Přihlaste se kódem.");
  if (Date.now() - Date.parse(row.last_used_at) > 3600_000) {
    await env.DB.prepare("UPDATE sessions SET last_used_at = ? WHERE id = ?").bind(now(), row.sid).run();
  }
  return row;
}
async function newCode(db) {
  const used = new Set((await all(db, "SELECT access_code FROM users")).map((r) => r.access_code));
  const space = 10 ** LIMITS.codeLength;
  if (used.size >= space * 0.9) throw new HttpError(409, "codes_full", "Došly volné kódy.");
  for (;;) {
    const a = new Uint32Array(1); crypto.getRandomValues(a);
    const c = String(a[0] % space).padStart(LIMITS.codeLength, "0");
    if (!used.has(c)) return c;
  }
}

// ---------------------------------------------------------------- načtení projektu (pracovní stav)
async function loadWorking(db, projectId) {
  const [members, blocks, bm, tasks, tm, status, acks, views] = await Promise.all([
    all(db, `SELECT pm.user_id, pm.is_team_member, pm.manager_level, u.display_name, u.active, u.last_seen_at,
      (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id AND s.scope = 'team') AS last_login_at FROM project_members pm
      JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ? ORDER BY u.display_name COLLATE NOCASE`, projectId),
    all(db, "SELECT * FROM blocks WHERE project_id = ? AND deleted = 0 ORDER BY sort_order, created_at", projectId),
    all(db, "SELECT bm.block_id, bm.user_id FROM block_members bm JOIN blocks b ON b.id = bm.block_id WHERE b.project_id = ? AND b.deleted = 0", projectId),
    all(db, "SELECT * FROM tasks WHERE project_id = ? AND deleted = 0 ORDER BY sort_order, created_at", projectId),
    all(db, "SELECT tm.task_id, tm.user_id FROM task_members tm JOIN tasks t ON t.id = tm.task_id WHERE t.project_id = ? AND t.deleted = 0", projectId),
    all(db, "SELECT ts.* FROM task_status ts JOIN tasks t ON t.id = ts.task_id WHERE t.project_id = ?", projectId),
    all(db, "SELECT a.* FROM task_acks a JOIN tasks t ON t.id = a.task_id WHERE t.project_id = ?", projectId),
    all(db, "SELECT user_id, seen_revision, seen_at FROM project_views WHERE project_id = ?", projectId),
  ]);
  const bmap = {}; for (const r of bm) (bmap[r.block_id] = bmap[r.block_id] || []).push(r.user_id);
  const tmap = {}; for (const r of tm) (tmap[r.task_id] = tmap[r.task_id] || []).push(r.user_id);
  return { members, blocks: blocks.map((b) => ({ ...b, members: bmap[b.id] || [] })), tasks: tasks.map((t) => ({ ...t, members: tmap[t.id] || [] })), status, acks, views };
}

function buildSnapshot(project, w, revision, publishedAt) {
  const names = Object.fromEntries(w.members.map((m) => [m.user_id, m.display_name]));
  return {
    revision, published_at: publishedAt,
    project: { id: project.id, name: project.name },
    members: w.members.filter((m) => m.is_team_member).map((m) => ({ id: m.user_id, name: m.display_name })),
    names,
    blocks: w.blocks.map((b) => ({
      id: b.id, name: b.name, team_instructions: b.team_instructions, admin_notes: b.admin_notes, members: b.members,
      tasks: w.tasks.filter((t) => t.block_id === b.id).map((t) => ({
        id: t.id, content: t.content, visibility: t.visibility, content_revision: t.content_revision, due_at: t.due_at, members: t.members,
      })),
    })),
  };
}

// ---------------------------------------------------------------- export
async function buildExport(db, project) {
  const w = await loadWorking(db, project.id);
  const st = Object.fromEntries(w.status.map((s) => [s.task_id, s]));
  const data = {
    app: "artimo-event-manager", schema_version: 1,
    project: { id: project.id, name: project.name, sort_order: project.sort_order },
    members: w.members.map((m) => ({ user_id: m.user_id, display_name: m.display_name, is_team_member: !!m.is_team_member, manager_level: m.manager_level })), // bez aktivity
    blocks: w.blocks.map((b) => ({
      id: b.id, name: b.name, team_instructions: b.team_instructions, admin_notes: b.admin_notes, sort_order: b.sort_order, members: b.members,
      tasks: w.tasks.filter((t) => t.block_id === b.id).map((t) => ({
        id: t.id, content: t.content, visibility: t.visibility, sort_order: t.sort_order, content_revision: t.content_revision, due_at: t.due_at, members: t.members,
        status: st[t.id] ? { completed_by: st[t.id].completed_by, completed_at: st[t.id].completed_at, problem_by: st[t.id].problem_by, problem_at: st[t.id].problem_at } : null,
        acks: w.acks.filter((a) => a.task_id === t.id).map((a) => ({ user_id: a.user_id, content_revision: a.content_revision, acked_at: a.acked_at })),
      })),
    })),
  };
  const fingerprint = await sha256(JSON.stringify(data));
  const exported = { ...data, exported_at: now(), fingerprint };
  return { json: exported, txt: exportTxt(exported), fingerprint };
}
function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function fmtDue(v) {
  if (!v) return "";
  const [d, t] = v.split("T"); const [y, m, dd] = d.split("-");
  return `${+dd}. ${+m}. ${y}${t ? " " + t : ""}`;
}
function exportTxt(x) {
  const name = Object.fromEntries(x.members.map((m) => [m.user_id, m.display_name]));
  const n = (id) => name[id] || id;
  const L = [];
  L.push(`PROJEKT: ${x.project.name}`, `Export: ${fmtTime(x.exported_at)}`, "");
  L.push("TÝM");
  for (const m of x.members) L.push(`- ${m.display_name}${m.manager_level ? ` (vedoucí: ${({ read: "Čtení", edit: "Editace", full: "Plná správa" })[m.manager_level]})` : ""}${m.is_team_member ? "" : " – není člen týmu"}`);
  for (const b of x.blocks) {
    L.push("", "=".repeat(60), `BLOK: ${b.name}`, `Členové: ${b.members.map(n).join(", ") || "–"}`);
    if (b.team_instructions) L.push("Týmové instrukce:", ...b.team_instructions.split("\n").map((s) => "  " + s));
    if (b.admin_notes) L.push("Interní poznámky:", ...b.admin_notes.split("\n").map((s) => "  " + s));
    for (const [label, vis] of [["Týmové úkoly", "team"], ["Interní úkoly", "admin"]]) {
      const ts = b.tasks.filter((t) => t.visibility === vis);
      if (!ts.length) continue;
      L.push(`${label}:`);
      for (const t of ts) {
        const s = t.status;
        L.push(`  [${s && s.completed_at ? "x" : " "}] ${t.content}${t.due_at ? ` (termín ${fmtDue(t.due_at)})` : ""}`);
        if (vis === "team") {
          const acked = new Set(t.acks.filter((a) => a.content_revision === t.content_revision).map((a) => a.user_id));
          L.push(`      Přiřazeno: ${t.members.map(n).join(", ") || "–"}`);
          if (t.members.length) L.push(`      Potvrzeno: ${t.members.filter((u) => acked.has(u)).length}/${t.members.length}${t.members.some((u) => !acked.has(u)) ? ` (chybí: ${t.members.filter((u) => !acked.has(u)).map(n).join(", ")})` : ""}`);
        }
        if (s && s.completed_at) L.push(`      Splnil(a): ${n(s.completed_by)}, ${fmtTime(s.completed_at)}`);
        if (s && s.problem_at) L.push(`      PROBLÉM: ${n(s.problem_by)}, ${fmtTime(s.problem_at)}`);
      }
    }
  }
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------- Admin API
async function adminApi(request, env, path, method) {
  const db = env.DB;
  const pub = await adminAuthApi(request, env, path, method);
  if (pub) return pub;
  const user = await adminUser(request, env);
  const body = method === "GET" || method === "DELETE" ? {} : await readJson(request);
  let m;

  if (path === "/me" && method === "GET") {
    return { user: pubUser(user, true), is_admin: !!user.is_admin, version: VERSION };
  }

  // ---- lidé
  if (path === "/users" && method === "GET") {
    const rows = await all(db, "SELECT * FROM users ORDER BY display_name COLLATE NOCASE");
    return { users: rows.map((u) => pubUser(u, !!user.is_admin)) };
  }
  if (path === "/users" && method === "POST") {
    need(user.is_admin ? "admin" : "read", "admin");
    const t = now();
    const u = { id: rid("u"), display_name: str(body.display_name, LIMITS.name, "Jméno", { required: true }), email: normEmail(body.email), is_admin: body.is_admin ? 1 : 0 };
    u.access_code = await newCode(db);
    try {
      await db.prepare("INSERT INTO users (id, display_name, access_code, email, is_admin, active, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)")
        .bind(u.id, u.display_name, u.access_code, u.email, u.is_admin, t, t).run();
    } catch (e) { dupEmail(e); }
    return { user: pubUser({ ...u, active: 1 }, true) };
  }
  if ((m = path.match(/^\/users\/([\w-]+)$/)) && method === "PATCH") {
    need(user.is_admin ? "admin" : "read", "admin");
    const u = await first(db, "SELECT * FROM users WHERE id = ?", m[1]);
    if (!u) throw new HttpError(404, "not_found", "Účet neexistuje.");
    const next = {
      display_name: body.display_name !== undefined ? str(body.display_name, LIMITS.name, "Jméno", { required: true }) : u.display_name,
      email: body.email !== undefined ? normEmail(body.email) : u.email,
      active: body.active !== undefined ? (body.active ? 1 : 0) : u.active,
      is_admin: body.is_admin !== undefined ? (body.is_admin ? 1 : 0) : u.is_admin,
    };
    if (u.id === user.id && (!next.active || !next.is_admin)) throw new HttpError(400, "self", "Vlastní účet nelze deaktivovat ani mu odebrat správu.");
    const stmts = [db.prepare("UPDATE users SET display_name = ?, email = ?, active = ?, is_admin = ?, updated_at = ? WHERE id = ?")
      .bind(next.display_name, next.email, next.active, next.is_admin, now(), u.id)];
    if (!next.active) stmts.push(db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(now(), u.id));
    try { await db.batch(stmts); } catch (e) { dupEmail(e); }
    return { user: pubUser({ ...u, ...next }, true) };
  }
  if ((m = path.match(/^\/users\/([\w-]+)\/code$/)) && method === "POST") {
    need(user.is_admin ? "admin" : "read", "admin");
    const u = await first(db, "SELECT id FROM users WHERE id = ?", m[1]);
    if (!u) throw new HttpError(404, "not_found", "Účet neexistuje.");
    const code = await newCode(db);
    await db.batch([
      db.prepare("UPDATE users SET access_code = ?, updated_at = ? WHERE id = ?").bind(code, now(), u.id),
      db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(now(), u.id),
    ]);
    return { access_code: code };
  }

  // ---- projekty
  if (path === "/projects" && method === "GET") {
    const rows = user.is_admin
      ? await all(db, "SELECT p.*, 'admin' AS level FROM projects p ORDER BY sort_order, created_at")
      : await all(db, `SELECT p.*, pm.manager_level AS level FROM projects p JOIN project_members pm ON pm.project_id = p.id
          WHERE pm.user_id = ? AND pm.manager_level IS NOT NULL ORDER BY p.sort_order, p.created_at`, user.id);
    const out = [];
    for (const p of rows) {
      const c = await first(db, `SELECT COUNT(*) AS total, SUM(CASE WHEN ts.completed_at IS NULL THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN ts.problem_at IS NOT NULL AND ts.completed_at IS NULL THEN 1 ELSE 0 END) AS problems
        FROM tasks t LEFT JOIN task_status ts ON ts.task_id = t.id WHERE t.project_id = ? AND t.deleted = 0`, p.id);
      out.push({ id: p.id, name: p.name, level: p.level, draft_revision: p.draft_revision, published_revision: p.published_revision,
        published_at: p.published_at, dirty: p.draft_revision !== p.published_revision, tasks_total: c.total || 0, tasks_open: c.open || 0, problems: c.problems || 0 });
    }
    return { projects: out, limit: LIMITS.activeProjects };
  }
  if (path === "/projects" && method === "POST") {
    need(user.is_admin ? "admin" : "read", "admin");
    const name = str(body.name, LIMITS.name, "Název", { required: true });
    await checkProjectLimit(db);
    const t = now(); const id = rid("p");
    const max = await first(db, "SELECT COALESCE(MAX(sort_order), 0) AS m FROM projects");
    await db.prepare("INSERT INTO projects (id, name, sort_order, draft_revision, published_revision, created_at, updated_at) VALUES (?,?,?,1,0,?,?)")
      .bind(id, name, (max.m || 0) + 1, t, t).run();
    return { id };
  }
  if (path === "/publish-all" && method === "POST") {
    need(user.is_admin ? "admin" : "read", "admin");
    const ps = await all(db, "SELECT * FROM projects WHERE draft_revision != published_revision");
    const done = [];
    for (const p of ps) { await publish(db, p, user); done.push(p.id); }
    return { published: done };
  }
  if (path === "/projects/import" && method === "POST") {
    need(user.is_admin ? "admin" : "read", "admin");
    return await importProject(db, body);
  }
  if (path === "/order" && method === "PUT") {
    return await reorder(db, user, body);
  }
  if ((m = path.match(/^\/projects\/([\w-]+)(\/.*)?$/))) {
    const pid = m[1]; const sub = m[2] || "";
    const { project, level } = await levelFor(db, user, pid);
    if (sub === "" && method === "GET") {
      const w = await loadWorking(db, pid);
      const snap = project.published_snapshot ? JSON.parse(project.published_snapshot) : null;
      const published = {};
      const publishedTeam = snap ? snap.members.map((x) => x.id) : [];
      if (snap) for (const b of snap.blocks) for (const t of b.tasks) published[t.id] = { content_revision: t.content_revision, members: t.members, block_id: b.id, published_in: t.published_in || snap.revision };
      return {
        project: { id: project.id, name: project.name, draft_revision: project.draft_revision, published_revision: project.published_revision,
          published_at: project.published_at, dirty: project.draft_revision !== project.published_revision },
        level, ...w, published, published_team: publishedTeam,
      };
    }
    if (sub === "" && method === "PATCH") {
      need(level, "full");
      const name = str(body.name, LIMITS.name, "Název", { required: true });
      const rev = await runGuarded(db, pid, intArg(body.base, "base"), [db.prepare("UPDATE projects SET name = ? WHERE id = ?").bind(name, pid)]);
      return { draft_revision: rev };
    }
    if (sub === "/members" && method === "PUT") {
      need(level, "full");
      return await setProjectMembers(db, pid, level, body);
    }
    if (sub === "/blocks" && method === "POST") {
      need(level, "edit");
      const t = now(); const id = rid("b");
      const max = await first(db, "SELECT COALESCE(MAX(sort_order), 0) AS m FROM blocks WHERE project_id = ? AND deleted = 0", pid);
      const rev = await runGuarded(db, pid, intArg(body.base, "base"), [db.prepare(`INSERT INTO blocks (id, project_id, name, team_instructions, admin_notes, sort_order, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?)`).bind(id, pid, str(body.name, LIMITS.name, "Název bloku", { required: true }), str(body.team_instructions, LIMITS.longText, "Týmové instrukce"),
        str(body.admin_notes, LIMITS.longText, "Interní poznámky"), (max.m || 0) + 1, t, t)]);
      return { id, draft_revision: rev };
    }
    if (sub === "/publish" && method === "POST") {
      need(level, "full");
      const rev = await publish(db, project, user);
      return { published_revision: rev };
    }
    if (sub === "/export" && method === "GET") {
      need(level, "admin");
      return await buildExport(db, project);
    }
    if (sub === "/archive" && method === "POST") {
      need(level, "admin");
      if (body.confirm !== true) throw new HttpError(400, "invalid", "Archivaci je nutné potvrdit.");
      const ex = await buildExport(db, project);
      if (ex.fingerprint !== body.fingerprint) throw new HttpError(409, "changed", "Projekt se od exportu změnil. Stáhněte export znovu.");
      await deleteProject(db, pid);
      return { archived: pid };
    }
  }

  // ---- bloky
  if ((m = path.match(/^\/blocks\/([\w-]+)(\/.*)?$/))) {
    const bid = m[1]; const sub = m[2] || "";
    const b = await first(db, "SELECT * FROM blocks WHERE id = ? AND deleted = 0", bid);
    if (!b) throw new HttpError(404, "not_found", "Blok neexistuje.");
    const { level } = await levelFor(db, user, b.project_id);
    const base = method === "DELETE" ? Number(new URL(request.url).searchParams.get("base")) : body.base;
    if (sub === "" && method === "PATCH") {
      need(level, "edit");
      const rev = await runGuarded(db, b.project_id, intArg(base, "base"), [db.prepare("UPDATE blocks SET name = ?, team_instructions = ?, admin_notes = ?, updated_at = ? WHERE id = ?").bind(
        body.name !== undefined ? str(body.name, LIMITS.name, "Název bloku", { required: true }) : b.name,
        body.team_instructions !== undefined ? str(body.team_instructions, LIMITS.longText, "Týmové instrukce") : b.team_instructions,
        body.admin_notes !== undefined ? str(body.admin_notes, LIMITS.longText, "Interní poznámky") : b.admin_notes, now(), bid)]);
      return { draft_revision: rev };
    }
    if (sub === "" && method === "DELETE") {
      need(level, "full");
      const rev = await runGuarded(db, b.project_id, intArg(base, "base"), [
        db.prepare("UPDATE blocks SET deleted = 1, updated_at = ? WHERE id = ?").bind(now(), bid),
        db.prepare("UPDATE tasks SET deleted = 1, updated_at = ? WHERE block_id = ?").bind(now(), bid),
      ]);
      return { draft_revision: rev };
    }
    if (sub === "/members" && method === "PUT") {
      need(level, "edit");
      const ids = idList(body.user_ids, "user_ids");
      const team = new Set((await all(db, "SELECT user_id FROM project_members WHERE project_id = ? AND is_team_member = 1", b.project_id)).map((r) => r.user_id));
      const bad = ids.filter((u) => !team.has(u));
      if (bad.length) throw new HttpError(400, "not_in_team", "Člen bloku musí být v týmu projektu.");
      const stmts = [db.prepare("DELETE FROM block_members WHERE block_id = ?").bind(bid),
        ...ids.map((u) => db.prepare("INSERT INTO block_members (block_id, user_id) VALUES (?,?)").bind(bid, u))];
      if (ids.length) stmts.push(db.prepare(`DELETE FROM task_members WHERE task_id IN (SELECT id FROM tasks WHERE block_id = ?) AND user_id NOT IN (${ph(ids.length)})`).bind(bid, ...ids));
      else stmts.push(db.prepare("DELETE FROM task_members WHERE task_id IN (SELECT id FROM tasks WHERE block_id = ?)").bind(bid));
      return { draft_revision: await runGuarded(db, b.project_id, intArg(base, "base"), stmts) };
    }
    if (sub === "/tasks" && method === "POST") {
      need(level, "edit");
      const cnt = await first(db, "SELECT COUNT(*) AS c FROM tasks WHERE project_id = ? AND deleted = 0", b.project_id);
      if (cnt.c >= LIMITS.tasksPerProject) throw new HttpError(409, "limit", `Projekt může mít nejvýše ${LIMITS.tasksPerProject} úkolů.`);
      const vis = body.visibility === "admin" ? "admin" : "team";
      const ids = vis === "team" && body.user_ids ? idList(body.user_ids, "user_ids") : [];
      await checkBlockMembers(db, bid, ids);
      const t = now(); const id = rid("t");
      const max = await first(db, "SELECT COALESCE(MAX(sort_order), 0) AS m FROM tasks WHERE block_id = ? AND deleted = 0", bid);
      const rev = await runGuarded(db, b.project_id, intArg(base, "base"), [
        db.prepare(`INSERT INTO tasks (id, project_id, block_id, content, visibility, sort_order, content_revision, due_at, created_at, updated_at)
          VALUES (?,?,?,?,?,?,1,?,?,?)`).bind(id, b.project_id, bid, str(body.content, LIMITS.content, "Text úkolu", { required: true }), vis, (max.m || 0) + 1, dueAt(body.due_at), t, t),
        ...ids.map((u) => db.prepare("INSERT INTO task_members (task_id, user_id) VALUES (?,?)").bind(id, u)),
      ]);
      return { id, draft_revision: rev };
    }
  }

  // ---- úkoly
  if ((m = path.match(/^\/tasks\/([\w-]+)(\/.*)?$/))) {
    const tid = m[1]; const sub = m[2] || "";
    const t = await first(db, "SELECT * FROM tasks WHERE id = ? AND deleted = 0", tid);
    if (!t) throw new HttpError(404, "not_found", "Úkol neexistuje.");
    const { level } = await levelFor(db, user, t.project_id);
    const base = method === "DELETE" ? Number(new URL(request.url).searchParams.get("base")) : body.base;
    if (sub === "" && method === "PATCH") {
      need(level, "edit");
      const content = body.content !== undefined ? str(body.content, LIMITS.content, "Text úkolu", { required: true }) : t.content;
      const vis = body.visibility !== undefined ? (body.visibility === "admin" ? "admin" : "team") : t.visibility;
      const due = body.due_at !== undefined ? dueAt(body.due_at) : t.due_at;
      const revBump = content !== t.content ? 1 : 0;
      const stmts = [db.prepare("UPDATE tasks SET content = ?, visibility = ?, due_at = ?, content_revision = content_revision + ?, updated_at = ? WHERE id = ?")
        .bind(content, vis, due, revBump, now(), tid)];
      if (vis === "admin") stmts.push(db.prepare("DELETE FROM task_members WHERE task_id = ?").bind(tid));
      return { draft_revision: await runGuarded(db, t.project_id, intArg(base, "base"), stmts), content_revision: t.content_revision + revBump };
    }
    if (sub === "" && method === "DELETE") {
      need(level, "edit");
      return { draft_revision: await runGuarded(db, t.project_id, intArg(base, "base"), [db.prepare("UPDATE tasks SET deleted = 1, updated_at = ? WHERE id = ?").bind(now(), tid)]) };
    }
    if (sub === "/members" && method === "PUT") {
      need(level, "edit");
      if (t.visibility !== "team") throw new HttpError(400, "invalid", "Interní úkol nemá přiřazení.");
      const ids = idList(body.user_ids, "user_ids");
      await checkBlockMembers(db, t.block_id, ids);
      return { draft_revision: await runGuarded(db, t.project_id, intArg(base, "base"), [
        db.prepare("DELETE FROM task_members WHERE task_id = ?").bind(tid),
        ...ids.map((u) => db.prepare("INSERT INTO task_members (task_id, user_id) VALUES (?,?)").bind(tid, u)),
      ]) };
    }
    if (["/complete", "/reopen", "/resolve"].includes(sub) && method === "POST") {
      need(level, "edit");
      const t2 = now();
      if (sub === "/complete") await setStatus(db, tid, { completed_by: user.id, completed_at: t2, problem_by: null, problem_at: null }, true);
      if (sub === "/reopen") await setStatus(db, tid, { completed_by: null, completed_at: null });
      if (sub === "/resolve") await setStatus(db, tid, { problem_by: null, problem_at: null });
      return { status: await first(db, "SELECT * FROM task_status WHERE task_id = ?", tid) };
    }
  }
  throw new HttpError(404, "not_found", "Neznámá adresa API.");
}

function pubUser(u, full) {
  const o = { id: u.id, display_name: u.display_name, active: !!u.active, is_admin: !!u.is_admin };
  if (full) { o.access_code = u.access_code; o.email = u.email || null; }
  return o;
}
function normEmail(v) {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim())) throw new HttpError(400, "invalid", "Neplatný e-mail.");
  return v.trim().toLowerCase();
}
function dupEmail(e) {
  if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, "duplicate", "Tento e-mail už má jiný účet.");
  throw e;
}
async function readJson(request) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > LIMITS.importBytes) throw new HttpError(413, "too_large", "Požadavek je příliš velký.");
  const text = await request.text();
  if (text.length > LIMITS.importBytes) throw new HttpError(413, "too_large", "Požadavek je příliš velký.");
  if (!text) return {};
  try { const v = JSON.parse(text); return v && typeof v === "object" ? v : {}; } catch { throw new HttpError(400, "invalid", "Neplatný JSON."); }
}
async function checkProjectLimit(db) {
  const c = await first(db, "SELECT COUNT(*) AS c FROM projects");
  if (c.c >= LIMITS.activeProjects) throw new HttpError(409, "limit", `Aktivních projektů může být nejvýše ${LIMITS.activeProjects}. Nejprve některý archivujte.`);
}
async function checkBlockMembers(db, blockId, ids) {
  if (!ids.length) return;
  const mem = new Set((await all(db, "SELECT user_id FROM block_members WHERE block_id = ?", blockId)).map((r) => r.user_id));
  if (ids.some((u) => !mem.has(u))) throw new HttpError(400, "not_in_block", "Úkol lze přiřadit jen členům bloku.");
}
async function setStatus(db, taskId, fields, insertOnly) {
  const cur = await first(db, "SELECT * FROM task_status WHERE task_id = ?", taskId);
  const t = now();
  const next = { completed_by: null, completed_at: null, problem_by: null, problem_at: null, ...(cur || {}), ...fields, updated_at: t };
  await db.prepare(`INSERT INTO task_status (task_id, completed_by, completed_at, problem_by, problem_at, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(task_id) DO UPDATE SET completed_by = excluded.completed_by, completed_at = excluded.completed_at,
    problem_by = excluded.problem_by, problem_at = excluded.problem_at, updated_at = excluded.updated_at`)
    .bind(taskId, next.completed_by, next.completed_at, next.problem_by, next.problem_at, t).run();
}

async function setProjectMembers(db, pid, level, body) {
  if (!Array.isArray(body.members)) throw new HttpError(400, "invalid", "Chybí seznam členů.");
  const current = await all(db, "SELECT * FROM project_members WHERE project_id = ?", pid);
  const curMap = Object.fromEntries(current.map((r) => [r.user_id, r]));
  const users = Object.fromEntries((await all(db, "SELECT id, active FROM users")).map((u) => [u.id, u]));
  const next = {};
  for (const x of body.members) {
    if (!x || typeof x.user_id !== "string" || !users[x.user_id]) throw new HttpError(400, "invalid", "Neznámý účet v seznamu členů.");
    let ml = x.manager_level || null;
    if (ml !== null && !MANAGER_LEVELS.includes(ml)) throw new HttpError(400, "invalid", "Neplatná úroveň vedoucího.");
    if (level !== "admin") ml = curMap[x.user_id] ? curMap[x.user_id].manager_level : null; // vedoucí nemění vedoucí
    const team = x.is_team_member ? 1 : 0;
    if (!team && !ml) continue;
    next[x.user_id] = { is_team_member: team, manager_level: ml };
  }
  if (level !== "admin") for (const r of current) if (r.manager_level && !next[r.user_id]) next[r.user_id] = { is_team_member: 0, manager_level: r.manager_level };
  const teamChanged = Object.keys({ ...curMap, ...next }).some((u) => (curMap[u] ? curMap[u].is_team_member : 0) !== (next[u] ? next[u].is_team_member : 0));
  const stmts = [db.prepare("DELETE FROM project_members WHERE project_id = ?").bind(pid)];
  for (const [u, v] of Object.entries(next)) stmts.push(db.prepare("INSERT INTO project_members (project_id, user_id, is_team_member, manager_level) VALUES (?,?,?,?)").bind(pid, u, v.is_team_member, v.manager_level));
  const removed = Object.keys(curMap).filter((u) => curMap[u].is_team_member && !(next[u] && next[u].is_team_member));
  if (removed.length) {
    stmts.push(db.prepare(`DELETE FROM block_members WHERE block_id IN (SELECT id FROM blocks WHERE project_id = ?) AND user_id IN (${ph(removed.length)})`).bind(pid, ...removed));
    stmts.push(db.prepare(`DELETE FROM task_members WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?) AND user_id IN (${ph(removed.length)})`).bind(pid, ...removed));
  }
  const rev = await runGuarded(db, pid, intArg(body.base, "base"), stmts, { bump: teamChanged });
  return { draft_revision: rev };
}

async function reorder(db, user, body) {
  const ids = idList(body.ids, "ids");
  if (body.type === "projects") {
    need(user.is_admin ? "admin" : "read", "admin");
    await db.batch(ids.map((id, i) => db.prepare("UPDATE projects SET sort_order = ? WHERE id = ?").bind(i + 1, id)));
    return { ok: true };
  }
  if (body.type === "blocks") {
    const { level } = await levelFor(db, user, String(body.parent_id));
    need(level, "edit");
    const cur = (await all(db, "SELECT id FROM blocks WHERE project_id = ? AND deleted = 0", body.parent_id)).map((r) => r.id);
    if (cur.length !== ids.length || cur.some((x) => !ids.includes(x))) throw new HttpError(409, "conflict", "Seznam bloků se mezitím změnil. Načtěte aktuální stav.");
    return { draft_revision: await runGuarded(db, body.parent_id, intArg(body.base, "base"), ids.map((id, i) => db.prepare("UPDATE blocks SET sort_order = ? WHERE id = ?").bind(i + 1, id))) };
  }
  if (body.type === "tasks") {
    const b = await first(db, "SELECT * FROM blocks WHERE id = ? AND deleted = 0", String(body.parent_id));
    if (!b) throw new HttpError(404, "not_found", "Blok neexistuje.");
    const { level } = await levelFor(db, user, b.project_id);
    need(level, "edit");
    const cur = (await all(db, "SELECT id FROM tasks WHERE block_id = ? AND deleted = 0", b.id)).map((r) => r.id);
    if (cur.length !== ids.length || cur.some((x) => !ids.includes(x))) throw new HttpError(409, "conflict", "Seznam úkolů se mezitím změnil. Načtěte aktuální stav.");
    return { draft_revision: await runGuarded(db, b.project_id, intArg(body.base, "base"), ids.map((id, i) => db.prepare("UPDATE tasks SET sort_order = ? WHERE id = ?").bind(i + 1, id))) };
  }
  throw new HttpError(400, "invalid", "Neznámý typ řazení.");
}

async function publish(db, project, user) {
  const w = await loadWorking(db, project.id);
  const rev = project.draft_revision;
  const t = now();
  const snap = buildSnapshot(project, w, rev, t);
  // u každého úkolu revize projektu, ve které bylo zveřejněno současné znění (pro „viděl, ale neakceptoval“)
  const prev = {};
  if (project.published_snapshot) { try { for (const b of JSON.parse(project.published_snapshot).blocks) for (const tk of b.tasks) prev[tk.id] = tk; } catch (e) {} }
  for (const b of snap.blocks) for (const tk of b.tasks) {
    const o = prev[tk.id];
    tk.published_in = o && o.content_revision === tk.content_revision && o.published_in ? o.published_in : rev;
  }
  const pid = project.id;
  const del = `SELECT id FROM tasks WHERE project_id = ? AND deleted = 1`;
  const stmts = [
    db.prepare("UPDATE projects SET published_revision = ?, published_snapshot = ?, published_at = ?, published_by = ? WHERE id = ?").bind(rev, JSON.stringify(snap), t, user.id, pid),
    db.prepare(`DELETE FROM task_status WHERE task_id IN (${del})`).bind(pid),
    db.prepare(`DELETE FROM task_acks WHERE task_id IN (${del})`).bind(pid),
    db.prepare(`DELETE FROM task_members WHERE task_id IN (${del})`).bind(pid),
    db.prepare("DELETE FROM tasks WHERE project_id = ? AND deleted = 1").bind(pid),
    db.prepare("DELETE FROM block_members WHERE block_id IN (SELECT id FROM blocks WHERE project_id = ? AND deleted = 1)").bind(pid),
    db.prepare("DELETE FROM blocks WHERE project_id = ? AND deleted = 1").bind(pid),
    db.prepare("DELETE FROM task_acks WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?) AND content_revision < (SELECT content_revision FROM tasks WHERE tasks.id = task_acks.task_id)").bind(pid),
  ];
  // projekt se při publikaci nesmí měnit: guard bez zvýšení revize
  await runGuarded(db, pid, rev, stmts, { bump: false });
  return rev;
}

async function deleteProject(db, pid) {
  const tq = "SELECT id FROM tasks WHERE project_id = ?";
  await db.batch([
    db.prepare(`DELETE FROM task_status WHERE task_id IN (${tq})`).bind(pid),
    db.prepare(`DELETE FROM task_acks WHERE task_id IN (${tq})`).bind(pid),
    db.prepare(`DELETE FROM task_members WHERE task_id IN (${tq})`).bind(pid),
    db.prepare("DELETE FROM tasks WHERE project_id = ?").bind(pid),
    db.prepare("DELETE FROM block_members WHERE block_id IN (SELECT id FROM blocks WHERE project_id = ?)").bind(pid),
    db.prepare("DELETE FROM blocks WHERE project_id = ?").bind(pid),
    db.prepare("DELETE FROM project_views WHERE project_id = ?").bind(pid),
    db.prepare("DELETE FROM project_members WHERE project_id = ?").bind(pid),
    db.prepare("DELETE FROM projects WHERE id = ?").bind(pid),
  ]);
}

async function importProject(db, body) {
  const x = body.data;
  const restoreManagers = body.restore_managers === true;
  const bad = (msg) => { throw new HttpError(400, "invalid_import", msg); };
  if (!x || typeof x !== "object" || x.app !== "artimo-event-manager") bad("Soubor není export Event Manageru.");
  if (x.schema_version !== 1) bad(`Nepodporovaná verze schématu (${x.schema_version}).`);
  if (!x.project || typeof x.project.id !== "string" || !Array.isArray(x.members) || !Array.isArray(x.blocks)) bad("Soubor je neúplný.");
  await checkProjectLimit(db);
  if (await first(db, "SELECT id FROM projects WHERE id = ?", x.project.id)) throw new HttpError(409, "exists", "Projekt se stejným ID už existuje.");
  const users = Object.fromEntries((await all(db, "SELECT id, display_name FROM users")).map((u) => [u.id, u]));
  const missing = x.members.filter((m) => !users[m.user_id]).map((m) => ({ user_id: m.user_id, display_name: m.display_name }));
  if (missing.length) throw new HttpError(400, "missing_users", "Některé osoby z exportu v evidenci chybí. Doplňte je nebo je z exportu odeberte.", { missing });
  const teamSet = new Set(x.members.filter((m) => m.is_team_member).map((m) => m.user_id));
  const ids = new Set();
  const uniq = (id) => { if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) || ids.has(id)) bad("Neplatné nebo duplicitní ID v souboru."); ids.add(id); };
  let taskCount = 0;
  for (const b of x.blocks) {
    uniq(b.id);
    if (!Array.isArray(b.members) || !Array.isArray(b.tasks)) bad("Blok je neúplný.");
    if (b.members.some((u) => !teamSet.has(u))) bad(`Blok „${b.name}“ má člena mimo tým projektu.`);
    for (const t of b.tasks) {
      uniq(t.id); taskCount++;
      if (!Array.isArray(t.members) || t.members.some((u) => !b.members.includes(u))) bad("Úkol má přiřazenou osobu mimo blok.");
      if (t.visibility === "admin" && t.members.length) bad("Interní úkol nesmí mít přiřazení.");
    }
  }
  if (taskCount > LIMITS.tasksPerProject) bad(`Projekt má víc než ${LIMITS.tasksPerProject} úkolů.`);
  const clash = await all(db, `SELECT id FROM blocks WHERE id IN (${ph(Math.max(ids.size, 1))}) UNION SELECT id FROM tasks WHERE id IN (${ph(Math.max(ids.size, 1))})`,
    ...(ids.size ? [...ids] : [""]), ...(ids.size ? [...ids] : [""]));
  if (clash.length) throw new HttpError(409, "exists", "ID bloků nebo úkolů už v databázi existují.");
  const t0 = now(); const pid = x.project.id;
  const max = await first(db, "SELECT COALESCE(MAX(sort_order), 0) AS m FROM projects");
  const st = [db.prepare("INSERT INTO projects (id, name, sort_order, draft_revision, published_revision, created_at, updated_at) VALUES (?,?,?,1,0,?,?)")
    .bind(pid, str(x.project.name, LIMITS.name, "Název", { required: true }), (max.m || 0) + 1, t0, t0)];
  for (const m of x.members) {
    const ml = restoreManagers && MANAGER_LEVELS.includes(m.manager_level) ? m.manager_level : null;
    if (!m.is_team_member && !ml) continue;
    st.push(db.prepare("INSERT INTO project_members (project_id, user_id, is_team_member, manager_level) VALUES (?,?,?,?)").bind(pid, m.user_id, m.is_team_member ? 1 : 0, ml));
  }
  x.blocks.forEach((b, bi) => {
    st.push(db.prepare("INSERT INTO blocks (id, project_id, name, team_instructions, admin_notes, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(b.id, pid, str(b.name, LIMITS.name, "Název bloku", { required: true }), str(b.team_instructions, LIMITS.longText, "Týmové instrukce"), str(b.admin_notes, LIMITS.longText, "Interní poznámky"), bi + 1, t0, t0));
    for (const u of b.members) st.push(db.prepare("INSERT INTO block_members (block_id, user_id) VALUES (?,?)").bind(b.id, u));
    b.tasks.forEach((t, ti) => {
      const rev = Number.isInteger(t.content_revision) && t.content_revision > 0 ? t.content_revision : 1;
      st.push(db.prepare(`INSERT INTO tasks (id, project_id, block_id, content, visibility, sort_order, content_revision, due_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(t.id, pid, b.id, str(t.content, LIMITS.content, "Text úkolu", { required: true }), t.visibility === "admin" ? "admin" : "team", ti + 1, rev, dueAt(t.due_at), t0, t0));
      for (const u of t.members) st.push(db.prepare("INSERT INTO task_members (task_id, user_id) VALUES (?,?)").bind(t.id, u));
      if (t.status && (t.status.completed_at || t.status.problem_at)) {
        const s = t.status;
        const ok = (u) => (u && users[u] ? u : null);
        st.push(db.prepare("INSERT INTO task_status (task_id, completed_by, completed_at, problem_by, problem_at, updated_at) VALUES (?,?,?,?,?,?)")
          .bind(t.id, s.completed_at ? ok(s.completed_by) : null, s.completed_at || null, s.problem_at ? ok(s.problem_by) : null, s.problem_at || null, t0));
      }
      for (const a of Array.isArray(t.acks) ? t.acks : []) {
        if (users[a.user_id] && Number.isInteger(a.content_revision)) st.push(db.prepare("INSERT OR IGNORE INTO task_acks (task_id, user_id, content_revision, acked_at) VALUES (?,?,?,?)").bind(t.id, a.user_id, a.content_revision, a.acked_at || t0));
      }
    });
  });
  await db.batch(st);
  return { id: pid, managers_restored: restoreManagers };
}

// ---------------------------------------------------------------- Team API
async function teamApi(request, env, path, method) {
  const db = env.DB;
  if (path === "/login" && method === "POST") return await teamLogin(request, env);
  if (path === "/logout" && method === "POST") {
    const token = getCookie(request, COOKIE);
    if (token) await db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?").bind(now(), await sha256(token)).run();
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": sessionCookie("", 0) } });
  }
  const user = await teamUser(request, env);
  const body = method === "GET" ? {} : await readJson(request);
  let m;
  if (path === "/data" && method === "GET") return await teamData(db, user);
  if (path === "/version" && method === "GET") {
    // levná kontrola změn pro automatickou aktualizaci (jen čtení)
    const a = await first(db, "SELECT group_concat(id || ':' || published_revision) AS p FROM (SELECT id, published_revision FROM projects WHERE published_revision > 0 ORDER BY id)");
    const b = await first(db, "SELECT MAX(updated_at) AS s FROM task_status");
    return { v: `${a && a.p || ""}|${b && b.s || ""}` };
  }
  if ((m = path.match(/^\/projects\/([\w-]+)\/ack-all$/)) && method === "POST") {
    const snap = await teamSnapshot(db, user, m[1]);
    const t = now(); const st = [];
    for (const b of snap.blocks) for (const tk of b.tasks)
      if (tk.visibility === "team" && tk.members.includes(user.id))
        st.push(db.prepare("INSERT OR IGNORE INTO task_acks (task_id, user_id, content_revision, acked_at) VALUES (?,?,?,?)").bind(tk.id, user.id, tk.content_revision, t));
    if (st.length) await db.batch(st);
    return { acked: st.length };
  }
  if ((m = path.match(/^\/tasks\/([\w-]+)\/(ack|complete|problem|unack|uncomplete|unproblem)$/)) && method === "POST") {
    const tid = m[1]; const action = m[2];
    const snap = await teamSnapshot(db, user, String(body.project_id || ""));
    let task = null;
    for (const b of snap.blocks) for (const tk of b.tasks) if (tk.id === tid) task = tk;
    if (!task || task.visibility !== "team" || !task.members.includes(user.id)) throw new HttpError(404, "not_found", "Úkol není dostupný. Aktualizujte data.");
    if (!action.startsWith("un") && body.content_revision !== task.content_revision) throw new HttpError(409, "stale", "Zadání úkolu se změnilo. Aktualizujte data.");
    const t = now();
    if (action === "unack") {
      await db.prepare("DELETE FROM task_acks WHERE task_id = ? AND user_id = ?").bind(tid, user.id).run();
    } else if (action === "uncomplete") {
      await setStatus(db, tid, { completed_by: null, completed_at: null });
    } else if (action === "unproblem") {
      await setStatus(db, tid, { problem_by: null, problem_at: null });
    } else if (action === "ack") {
      await db.prepare("INSERT OR IGNORE INTO task_acks (task_id, user_id, content_revision, acked_at) VALUES (?,?,?,?)").bind(tid, user.id, task.content_revision, t).run();
    } else {
      const cur = await first(db, "SELECT * FROM task_status WHERE task_id = ?", tid);
      if (action === "complete" && !(cur && cur.completed_at)) await setStatus(db, tid, { completed_by: user.id, completed_at: t, problem_by: null, problem_at: null });
      if (action === "problem") {
        if (cur && cur.completed_at) throw new HttpError(409, "completed", "Úkol je už splněný.");
        if (!(cur && cur.problem_at)) await setStatus(db, tid, { problem_by: user.id, problem_at: t });
      }
    }
    return { task: await taskLive(db, user, tid, task) };
  }
  throw new HttpError(404, "not_found", "Neznámá adresa API.");
}

async function teamLogin(request, env) {
  const db = env.DB;
  const ip = request.headers.get("cf-connecting-ip") || "local";
  const f = await first(db, "SELECT * FROM login_fail WHERE ip = ?", ip);
  const fresh = f && Date.now() - f.first_at < LIMITS.loginWindowMs;
  if (fresh && f.count >= LIMITS.loginFails) throw new HttpError(429, "too_many", "Příliš mnoho pokusů. Zkuste to za 15 minut.");
  const body = await readJson(request);
  const code = typeof body.code === "string" ? body.code.trim() : "";
  const u = /^\d{4}$/.test(code) ? await first(db, "SELECT * FROM users WHERE access_code = ? AND active = 1", code) : null;
  if (!u) {
    if (fresh) await db.prepare("UPDATE login_fail SET count = count + 1 WHERE ip = ?").bind(ip).run();
    else await db.prepare("INSERT INTO login_fail (ip, count, first_at) VALUES (?,1,?) ON CONFLICT(ip) DO UPDATE SET count = 1, first_at = excluded.first_at").bind(ip, Date.now()).run();
    throw new HttpError(401, "bad_code", "Neplatný kód.");
  }
  if (f) await db.prepare("DELETE FROM login_fail WHERE ip = ?").bind(ip).run();
  return new Response(JSON.stringify({ user: { id: u.id, display_name: u.display_name } }), {
    headers: { "content-type": "application/json", "cache-control": "no-store", "set-cookie": await startSession(db, u.id, "team") },
  });
}

async function teamSnapshot(db, user, projectId) {
  const p = await first(db, "SELECT published_snapshot FROM projects WHERE id = ? AND published_revision > 0", projectId);
  if (!p) throw new HttpError(404, "not_found", "Projekt není dostupný. Aktualizujte data.");
  const snap = JSON.parse(p.published_snapshot);
  if (!snap.members.some((m) => m.id === user.id)) throw new HttpError(404, "not_found", "Projekt není dostupný. Aktualizujte data.");
  return snap;
}

async function taskLive(db, user, tid, task) {
  const s = await first(db, "SELECT * FROM task_status WHERE task_id = ?", tid);
  const a = await first(db, "SELECT 1 AS x FROM task_acks WHERE task_id = ? AND user_id = ? AND content_revision = ?", tid, user.id, task.content_revision);
  return { id: tid, acked: !!a, completed_by: s ? s.completed_by : null, completed_at: s ? s.completed_at : null, problem_by: s ? s.problem_by : null, problem_at: s ? s.problem_at : null };
}

async function teamData(db, user) {
  const rows = await all(db, "SELECT id, published_revision, published_snapshot FROM projects WHERE published_revision > 0 ORDER BY sort_order, created_at");
  const out = []; const views = []; const t = now();
  for (const p of rows) {
    const snap = JSON.parse(p.published_snapshot);
    if (!snap.members.some((m) => m.id === user.id)) continue;
    const blocks = snap.blocks.filter((b) => b.members.includes(user.id));
    const taskIds = [];
    const bl = blocks.map((b) => {
      const tasks = b.tasks.filter((tk) => tk.visibility === "team" && tk.members.includes(user.id));
      taskIds.push(...tasks.map((x) => x.id));
      return { id: b.id, name: b.name, team_instructions: b.team_instructions, tasks: tasks.map((tk) => ({
        id: tk.id, content: tk.content, due_at: tk.due_at, content_revision: tk.content_revision, assignees: tk.members.map((u) => snap.names[u] || "?") })) };
    });
    if (taskIds.length) {
      const st = Object.fromEntries((await all(db, `SELECT * FROM task_status WHERE task_id IN (${ph(taskIds.length)})`, ...taskIds)).map((s) => [s.task_id, s]));
      const acks = await all(db, `SELECT task_id, content_revision FROM task_acks WHERE user_id = ? AND task_id IN (${ph(taskIds.length)})`, user.id, ...taskIds);
      const ackSet = new Set(acks.map((a) => a.task_id + ":" + a.content_revision));
      for (const b of bl) for (const tk of b.tasks) {
        const s = st[tk.id];
        Object.assign(tk, { acked: ackSet.has(tk.id + ":" + tk.content_revision), completed_by: s && s.completed_by ? snap.names[s.completed_by] || "Správce" : null,
          completed_at: s ? s.completed_at : null, problem_by: s && s.problem_by ? snap.names[s.problem_by] || "?" : null, problem_at: s ? s.problem_at : null });
      }
    }
    out.push({ id: p.id, name: snap.project.name, revision: snap.revision, published_at: snap.published_at, blocks: bl });
    views.push(db.prepare(`INSERT INTO project_views (project_id, user_id, seen_revision, seen_at) VALUES (?,?,?,?)
      ON CONFLICT(project_id, user_id) DO UPDATE SET seen_revision = excluded.seen_revision, seen_at = excluded.seen_at`).bind(p.id, user.id, p.published_revision, t));
  }
  views.push(db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").bind(t, user.id));
  await db.batch(views);
  return { user: { id: user.id, display_name: user.display_name }, projects: out, loaded_at: t, version: VERSION };
}

// ---------------------------------------------------------------- vstup
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const mode = env.MODE === "admin" ? "admin" : "team";
    const method = request.method.toUpperCase();
    try {
      if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        return new Response(mode === "admin" ? ADMIN_HTML : TEAM_HTML, { headers: {
          "content-type": "text/html; charset=utf-8", "cache-control": "no-cache",
          "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY",
          "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
        } });
      }
      if (url.pathname === "/api/v1/status") return json({ ok: true, mode, version: VERSION });
      const prefix = `/api/v1/${mode}`;
      if (!url.pathname.startsWith(prefix + "/")) return json({ error: "not_found", message: "Neznámá adresa." }, 404);
      if (method !== "GET") {
        const origin = request.headers.get("origin");
        if (origin && origin !== url.origin) throw new HttpError(403, "origin", "Požadavek z jiné adresy byl odmítnut.");
        if (method !== "DELETE" && !(request.headers.get("content-type") || "").includes("application/json")) throw new HttpError(415, "content_type", "Očekáván JSON.");
      }
      await ensureSchema(env.DB);
      const path = url.pathname.slice(prefix.length);
      const res = mode === "admin" ? await adminApi(request, env, path, method) : await teamApi(request, env, path, method);
      return res instanceof Response ? res : json(res);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message, ...(e.extra || {}) }, e.status);
      console.error("EM error", e && e.stack ? e.stack : e);
      return json({ error: "server", message: "Chyba serveru. Zkuste to znovu." }, 500);
    }
  },
};
