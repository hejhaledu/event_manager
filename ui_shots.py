import json, os
from playwright.sync_api import sync_playwright
codes = json.loads(open("/tmp/dev.log").read().splitlines()[0])
OUT = os.environ.get("SHOTS", "shots")
os.makedirs(OUT, exist_ok=True)
SIZES = [(1280, 720), (1920, 1080), (390, 844), (375, 667), (440, 956)]
errors, problems = [], []
def check(page, label):
    sw = page.evaluate("document.documentElement.scrollWidth"); iw = page.evaluate("innerWidth")
    if sw > iw: problems.append(f"{label}: vodorovné posouvání {sw}>{iw}")
    r = page.evaluate("""() => { const n=document.querySelector('nav.tabs'); const f=document.querySelector('footer.foot');
      if(!n||!f||getComputedStyle(n).display==='none') return null; window.scrollTo(0,document.body.scrollHeight);
      return [f.getBoundingClientRect().bottom, n.getBoundingClientRect().top]; }""")
    if r and r[0] > r[1] + 1: problems.append(f"{label}: patička pod lištou {r}")
    page.evaluate("window.scrollTo(0,0)")
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for w, h in SIZES:
        tag = f"{w}x{h}"; mobile = w < 760
        ctx = br.new_context(viewport={"width": w, "height": h}, has_touch=mobile, is_mobile=mobile)
        pg = ctx.new_page()
        pg.on("console", lambda m, tag=tag: errors.append(f"{tag} console: {m.text}") if m.type == "error" and "401" not in m.text else None)
        pg.on("pageerror", lambda e, tag=tag: errors.append(f"{tag} pageerror: {e}"))
        pg.goto("http://localhost:8787/"); pg.wait_for_selector("#code"); pg.fill("#code", codes["admin"]); pg.wait_for_selector(".member")
        pg.wait_for_timeout(150)
        pg.screenshot(path=f"{OUT}/admin_projects_{tag}.png", full_page=True); check(pg, f"admin projekty {tag}")
        if w in (1280, 390):
            pg.click("[data-pset] >> nth=0"); pg.wait_for_selector("[data-pedit]")
            pg.click("#npOpen"); pg.click("#projMenu"); pg.click("#addSearch"); pg.fill("#addSearch", "a")
            pg.screenshot(path=f"{OUT}/admin_projects_open_{tag}.png", full_page=True); check(pg, f"admin projekty otevřené {tag}")
        pg.click("[data-nav=manage] >> visible=true"); pg.wait_for_selector(".block")
        pg.wait_for_timeout(150)
        pg.screenshot(path=f"{OUT}/admin_manage_{tag}.png", full_page=True); check(pg, f"admin správa {tag}")
        if w in (1280, 390):
            pg.click("[data-tset] >> nth=0"); pg.click("[data-bset] >> nth=1")
            pg.screenshot(path=f"{OUT}/admin_manage_open_{tag}.png", full_page=True); check(pg, f"admin správa otevřená {tag}")
        pg.click("[data-nav=settings] >> visible=true"); pg.wait_for_selector("[data-log]"); check(pg, f"admin nastavení {tag}")
        t = ctx.new_page()
        t.on("console", lambda m, tag=tag: errors.append(f"{tag} team console: {m.text}") if m.type == "error" and "401" not in m.text else None)
        t.on("pageerror", lambda e, tag=tag: errors.append(f"{tag} team pageerror: {e}"))
        t.goto("http://localhost:8788/"); t.wait_for_selector("#code")
        t.screenshot(path=f"{OUT}/team_login_{tag}.png"); check(t, f"team login {tag}")
        t.fill("#code", codes["pavel"]); t.wait_for_selector(".row-t")
        t.screenshot(path=f"{OUT}/team_main_{tag}.png", full_page=True); check(t, f"team {tag}")
        if w == 390:
            t.click("#pickB"); t.wait_for_selector(".opt"); t.screenshot(path=f"{OUT}/team_pick_{tag}.png")
        ctx.close()
    br.close()
print("\n".join(errors) or "konzole bez chyb")
print("\n".join(problems) or "rozměry OK")
