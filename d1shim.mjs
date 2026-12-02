import { DatabaseSync } from "node:sqlite";
class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...a) { for (const x of a) if (x === undefined) throw new Error("D1_TYPE_ERROR: undefined bind"); return new Stmt(this.db, this.sql, a); }
  _p() { return this.db.prepare(this.sql); }
  async all() { return { results: this._p().all(...this.args).map((r) => ({ ...r })), success: true }; }
  async first(col) { const r = this._p().get(...this.args); if (!r) return null; return col ? r[col] : { ...r }; }
  async run() { const i = this._p().run(...this.args); return { success: true, meta: { changes: Number(i.changes) } }; }
  _exec() { const s = this._p(); return /^\s*(select|with)/i.test(this.sql) ? s.all(...this.args) : s.run(...this.args); }
}
export class D1 {
  constructor(file = ":memory:") { this.db = new DatabaseSync(file); }
  prepare(sql) { return new Stmt(this.db, sql); }
  async batch(stmts) {
    this.db.exec("BEGIN");
    try { const out = stmts.map((s) => s._exec()); this.db.exec("COMMIT"); return out.map(() => ({ success: true })); }
    catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  async exec(sql) { this.db.exec(sql); }
}
