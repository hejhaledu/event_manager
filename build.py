import json, re, pathlib, sys
VERSION = "1.6"
root = pathlib.Path(__file__).parent
src = root / "src"
def page(name):
    p = src / f"{name}.html"
    h = p.read_text(encoding="utf-8") if p.exists() else "<!doctype html><title>stub</title>"
    common_css = (src / "common.css").read_text(encoding="utf-8") if (src / "common.css").exists() else ""
    common_js = (src / "common.js").read_text(encoding="utf-8") if (src / "common.js").exists() else ""
    font = (root / "build" / "font.css").read_text(encoding="utf-8") if (root / "build" / "font.css").exists() else ""
    h = h.replace("/*__FONT__*/", font).replace("/*__COMMON_CSS__*/", common_css).replace("/*__COMMON_JS__*/", common_js).replace("__VERSION__", VERSION)
    # pravidlo: :hover jen v @media (hover:hover) – kontrola
    css = "\n".join(re.findall(r"<style>(.*?)</style>", h, re.S))
    stripped = re.sub(r"@media\s*\(hover:\s*hover\)\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}", "", css)
    if ":hover" in stripped:
        sys.exit(f"{name}: :hover mimo @media (hover:hover)")
    for bad in ["??=", "||=", "&&="]:
        if bad in h: sys.exit(f"{name}: zakázaná syntaxe {bad}")
    if re.search(r"[;{\s]inset\s*:", css): sys.exit(f"{name}: CSS inset")
    return h
w = (src / "worker.js").read_text(encoding="utf-8")
admin, team = page("admin"), page("team")
w = w.replace("__ADMIN_HTML__", json.dumps(admin, ensure_ascii=False)).replace("__TEAM_HTML__", json.dumps(team, ensure_ascii=False)).replace("__VERSION__", VERSION)
(root / "dist").mkdir(exist_ok=True)
(root / "dist" / "worker.js").write_text(w, encoding="utf-8")
(root / "build" / "worker.mjs").write_text(w, encoding="utf-8")
(root / "dist" / f"admin_v{VERSION}.html").write_text(admin, encoding="utf-8")
(root / "dist" / f"team_v{VERSION}.html").write_text(team, encoding="utf-8")
print("ok", len(w)//1024, "KB")
