import { D1 } from "./d1shim.mjs";
import { webcrypto as crypto } from "node:crypto";

const b64u = (buf) => Buffer.from(buf).toString("base64url");

export async function makeEnv(file) {
  const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  jwk.kid = "k1"; jwk.alg = "RS256";
  const db = new D1(file);
  const common = { DB: db };
  const adminEnv = { ...common, MODE: "admin" };
  const teamEnv = { ...common, MODE: "team" };
  async function jwt(email, { aud = "aud-test", exp = Math.floor(Date.now() / 1000) + 3600, key = kp.privateKey } = {}) {
    const h = b64u(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
    const p = b64u(JSON.stringify({ aud: [aud], email, exp, iss: "https://test.cloudflareaccess.com" }));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(h + "." + p));
    return h + "." + p + "." + b64u(sig);
  }
  return { db, adminEnv, teamEnv, jwt };
}

export function clients(worker, env) {
  const ORIGIN = "https://em.test";
  async function call(e, method, path, body, headers = {}) {
    const init = { method, headers: { ...headers } };
    if (body !== undefined) { init.body = JSON.stringify(body); init.headers["content-type"] = "application/json"; }
    const res = await worker.fetch(new Request(ORIGIN + path, init), e);
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  let ipn = 0;
  function admin(code) {
    let cookie = ""; const ip = "10.0.0." + (++ipn);
    const f = async (m, p, b) => {
      const r = await call(env.adminEnv, m, "/api/v1/admin" + p, b, { cookie, "cf-connecting-ip": ip });
      const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
      return r;
    };
    const c = { get: (p) => f("GET", p), post: (p, b = {}) => f("POST", p, b), patch: (p, b) => f("PATCH", p, b), put: (p, b) => f("PUT", p, b), del: (p) => f("DELETE", p), raw: call,
      login: async () => f("POST", "/login", { code: c.code }), code };
    return c;
  }
  function team(ip = "1.1.1.1") {
    let cookie = "";
    const f = async (m, p, b) => {
      const r = await call(env.teamEnv, m, "/api/v1/team" + p, b, { cookie, "cf-connecting-ip": ip });
      const sc = r.headers.get("set-cookie");
      if (sc) cookie = sc.split(";")[0];
      return r;
    };
    return { get: (p) => f("GET", p), post: (p, b = {}) => f("POST", p, b), login: (code) => f("POST", "/login", { code }), get cookie() { return cookie; } };
  }
  return { admin, team, call };
}
