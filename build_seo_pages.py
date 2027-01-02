#!/usr/bin/env python3
"""
Generate high-value static SEO hub pages, marquee venue pages, standalone
Pit Calculator pages, and a unified sitemap.xml directly from races.json.
"""
import collections, html, json, math, os, re, urllib.parse

SITE = "https://americandirtmedia.github.io/"
OG_IMG = SITE + "og-banner-1200x630.png"
UPDATED = "2027-01-02"

STATE_NAMES = {
    "AL":"Alabama","AZ":"Arizona","AR":"Arkansas","CA":"California","CO":"Colorado",
    "DE":"Delaware","FL":"Florida","GA":"Georgia","HI":"Hawaii","IA":"Iowa","ID":"Idaho",
    "IL":"Illinois","IN":"Indiana","KS":"Kansas","KY":"Kentucky","LA":"Louisiana",
    "MA":"Massachusetts","MD":"Maryland","MI":"Michigan","MN":"Minnesota","MO":"Missouri",
    "MS":"Mississippi","MT":"Montana","NC":"North Carolina","ND":"North Dakota",
    "NE":"Nebraska","NH":"New Hampshire","NJ":"New Jersey","NM":"New Mexico","NV":"Nevada",
    "NY":"New York","OH":"Ohio","OK":"Oklahoma","ON":"Ontario (Canada)","OR":"Oregon",
    "PA":"Pennsylvania","SC":"South Carolina","SD":"South Dakota","TN":"Tennessee",
    "TX":"Texas","UT":"Utah","VA":"Virginia","VT":"Vermont","WA":"Washington",
    "WI":"Wisconsin","WV":"West Virginia","WY":"Wyoming","BAJA":"Baja California (Mexico)","BC":"British Columbia (Canada)",
}

def slugify(s):
    s = re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")
    return s or "venue"

def hav_mi(a, b):
    la1, lo1 = math.radians(a[0]), math.radians(a[1])
    la2, lo2 = math.radians(b[0]), math.radians(b[1])
    h = math.sin((la2 - la1)/2)**2 + math.cos(la1)*math.cos(la2)*math.sin((lo2 - lo1)/2)**2
    return round(3958.8 * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h)))

BASE_CSS = """
*{box-sizing:border-box;margin:0;padding:0}
body{background:#07090f;color:#f8fafc;font-family:Inter,system-ui,-apple-system,sans-serif;line-height:1.5;padding-bottom:44px}
.stripe{height:4px;background:linear-gradient(90deg,#dc2626 0%,#f5b700 45%,#3b82f6 76%,#14b8a6 100%)}
header{background:#0a0e16;border-bottom:1px solid rgba(148,163,184,0.2);padding:14px 16px}
.hdr-in{max-width:1040px;margin:0 auto;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.brand{color:#f8fafc;text-decoration:none;font-weight:900;font-style:italic;font-size:20px;letter-spacing:0.02em;text-transform:uppercase}
.brand span{background:#f5b700;color:#0b1120;font-style:normal;font-size:11px;padding:2px 6px;border-radius:4px;margin-left:6px}
.btn{display:inline-flex;align-items:center;gap:6px;background:#f5b700;color:#0b1120;font-weight:800;font-size:13px;padding:9px 14px;border-radius:9px;text-decoration:none;text-transform:uppercase;border:none;cursor:pointer}
.btn-ghost{background:#111827;color:#e2e8f0;border:1px solid rgba(148,163,184,0.3)}
main{max-width:1040px;margin:0 auto;padding:22px 16px}
.bc{font-size:12px;color:#94a3b8;margin-bottom:12px}
.bc a{color:#fbbf24;text-decoration:none}
.hero{background:#0e131d;border:1px solid rgba(245,183,0,0.4);border-radius:15px;padding:20px;margin-bottom:18px}
.hero h1{font-size:30px;line-height:1.12;color:#f8fafc;margin-bottom:8px}
.hero p{color:#cbd5e1;font-size:14.5px;max-width:740px}
.kpis{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
.kpi{background:#090d16;border:1px solid rgba(148,163,184,0.2);border-radius:10px;padding:8px 14px}
.kpi strong{display:block;font-size:22px;color:#fbbf24;line-height:1.05}
.kpi span{font-size:11px;text-transform:uppercase;color:#94a3b8;font-weight:700}
.cta-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:15px}
h2{font-size:19px;text-transform:uppercase;color:#fbbf24;margin:20px 0 10px;letter-spacing:0.03em}
.tbl-wrap{overflow-x:auto;background:#0e131d;border:1px solid rgba(148,163,184,0.2);border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:13px;min-width:580px}
th,td{padding:9px 11px;border-bottom:1px solid rgba(148,163,184,0.14);text-align:left;vertical-align:top}
th{background:#111827;color:#fbbf24;font-size:11.5px;text-transform:uppercase;letter-spacing:0.04em}
td a{color:#93c5fd;text-decoration:none}
.pill{display:inline-block;padding:2px 7px;border-radius:5px;font-size:10.5px;font-weight:800;background:rgba(245,183,0,0.18);color:#fde68a}
.links-grid{display:flex;flex-wrap:wrap;gap:8px}
.chip{background:#0e131d;border:1px solid rgba(148,163,184,0.25);border-radius:999px;padding:6px 12px;color:#e2e8f0;font-size:12.5px;font-weight:600;text-decoration:none}
.chip:hover{border-color:#f5b700;color:#fbbf24}
.calc-card{background:#0e131d;border:1px solid rgba(148,163,184,0.24);border-radius:14px;padding:18px}
.fgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:14px}
label{display:block;font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;margin-bottom:4px}
input,select{width:100%;background:#090d16;color:#f8fafc;border:1px solid rgba(148,163,184,0.3);border-radius:9px;padding:10px;font-size:15px}
.out-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.out-box{background:#090d16;border:1px solid rgba(245,183,0,0.38);border-radius:10px;padding:12px;text-align:center}
.out-box strong{display:block;font-size:26px;color:#fbbf24}
.out-box span{font-size:11px;color:#94a3b8;text-transform:uppercase;font-weight:700}
footer{max-width:1040px;margin:28px auto 0;padding:16px;border-top:1px solid rgba(148,163,184,0.18);font-size:12px;color:#94a3b8;display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px}
footer a{color:#fbbf24;text-decoration:none}
"""

def page_shell(title, desc, rel_root, canonical_path, bc_items, body_html, ld_objects=None, extra_script=""):
    canon = SITE + canonical_path.lstrip("/")
    bc_ld = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": name, "item": SITE + href.lstrip("/")}
            for i, (name, href) in enumerate(bc_items)
        ],
    }
    scripts = [f'<script type="application/ld+json">{json.dumps(bc_ld, ensure_ascii=False, separators=(",", ":"))}</script>']
    for obj in (ld_objects or []):
        scripts.append(f'<script type="application/ld+json">{json.dumps(obj, ensure_ascii=False, separators=(",", ":"))}</script>')
    bc_html = " / ".join(
        f'<a href="{rel_root}{href.lstrip("/")}">{html.escape(name)}</a>' if i < len(bc_items) - 1 else html.escape(name)
        for i, (name, href) in enumerate(bc_items)
    )
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>{html.escape(title)}</title>
<meta name="description" content="{html.escape(desc)}">
<link rel="canonical" href="{canon}">
<meta property="og:type" content="website">
<meta property="og:title" content="{html.escape(title)}">
<meta property="og:description" content="{html.escape(desc)}">
<meta property="og:url" content="{canon}">
<meta property="og:image" content="{OG_IMG}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" href="{rel_root}icon-192.png">
<style>{BASE_CSS}</style>
{"".join(scripts)}
</head>
<body>
<div class="stripe"></div>
<header><div class="hdr-in">
  <a class="brand" href="{rel_root}">American Dirt™<span>2027</span></a>
  <div style="display:flex;gap:8px;flex-wrap:wrap;">
    <a class="btn btn-ghost" href="{rel_root}?tab=map">Track Map</a>
    <a class="btn btn-ghost" href="{rel_root}?tab=garage">Team Garage</a>
    <a class="btn" href="{rel_root}">Open Free App</a>
  </div>
</div></header>
<main>
  <nav class="bc" aria-label="Breadcrumb">{bc_html}</nav>
  {body_html}
</main>
<footer>
  <span>© 2026–2027 American Dirt™ (American Dirt Media). Free offline schedule &amp; Team Garage app.</span>
  <div style="display:flex;gap:14px;flex-wrap:wrap;">
    <a href="{rel_root}">Home Hub</a>
    <a href="{rel_root}tools/quick-change-gear-calculator/">Gear Calc</a>
    <a href="{rel_root}tools/tire-stagger-calculator/">Stagger Calc</a>
    <a href="{rel_root}tools/corner-weight-calculator/">Scale Calc</a>
  </div>
</footer>
{extra_script}
</body></html>"""

def render_table(rows, rel_root, track_slugs):
    out = []
    for r in rows[:180]:
        iso, dl, ev, trk, city, st, ser, disc, surf, bc, note, cr = r[:12]
        rid = r[13] if len(r) > 13 else ""
        ev_link = f'<a href="{rel_root}?event={html.escape(rid)}">{html.escape(ev)}</a>' if rid else html.escape(ev)
        tslug = track_slugs.get(trk)
        trk_cell = f'<a href="{rel_root}tracks/{tslug}/">{html.escape(trk)}</a>' if tslug else html.escape(trk)
        crown_tag = ' <span class="pill">★</span>' if cr == 1 else ""
        out.append(
            f"<tr><td>{html.escape(dl)}</td><td>{ev_link}{crown_tag}</td><td>{trk_cell}<br><span style='color:#94a3b8;font-size:11.5px;'>{html.escape(city)}, {html.escape(st)}</span></td>"
            f"<td>{html.escape(ser)}</td><td>{html.escape(disc)}</td><td>{html.escape(bc or '—')}</td></tr>"
        )
    more = f"<p style='font-size:12.5px;color:#94a3b8;margin-top:8px;'>Showing first 180 of {len(rows)} entries. Open the free app to search, filter, and map all {len(rows)}.</p>" if len(rows) > 180 else ""
    return f'<div class="tbl-wrap"><table><thead><tr><th>Date</th><th>Event</th><th>Venue</th><th>Series</th><th>Class</th><th>Stream / TV</th></tr></thead><tbody>{"".join(out)}</tbody></table></div>{more}'

def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    data = json.load(open(os.path.join(base_dir, "races.json"), "r", encoding="utf-8"))
    global UPDATED
    UPDATED = data.get("updated") or UPDATED
    races = data["races"]
    tc = data["trackCoords"]
    ti = data.get("trackInfo", {})

    sitemap_urls = [
        (SITE, "weekly", "1.0"),
        (SITE + "?tab=races", "weekly", "0.9"),
        (SITE + "?tab=map", "weekly", "0.8"),
        (SITE + "?tab=tracks", "weekly", "0.8"),
        (SITE + "?tab=trip", "monthly", "0.6"),
        (SITE + "?tab=garage", "monthly", "0.8"),
    ]

    # Pick 20 marquee venues (diverse: dirt ovals + SxS + MX + ATV + Flat Track!)
    marquee_names = [
        "Eldora Speedway", "Knoxville Raceway", "Williams Grove Speedway", "Port Royal Speedway",
        "Kokomo Speedway", "Fairbury Speedway", "Lucas Oil Speedway", "Huset's Speedway",
        "Volusia Speedway Park", "I-55 Raceway Park", "Florence Speedway", "Cedar Lake Speedway",
        "Oswego Speedway", "Tulsa Expo Raceway", "Crandon International Raceway",
        "Angel Stadium", "RedBud MX", "Ironman Raceway", "Daytona International Speedway",
        "Barnwell Mountain Recreation Area"
    ]
    marquee_names = [n for n in marquee_names if n in tc]
    track_slugs = {n: slugify(n) for n in marquee_names}

    top_states = ["PA", "MO", "IL", "CA", "FL", "OK", "IN"]
    divisions = [
        ("410-sprint-cars", "410 Sprint Cars", "410 Winged & Non-Wing", lambda r: "410" in r[7], "410 Winged"),
        ("dirt-late-models", "Dirt Late Models", "Super & Crate Late Models", lambda r: "Late Models" in r[7], "Late Models"),
        ("sxs-utv", "SxS / UTV Off-Road", "Champ Off-Road, WORCS, BITD, ULTRA4, Outlaw SXS & Baja", lambda r: "SxS / UTV" in r[7], "SxS / UTV"),
        ("motocross-supercross", "Motocross & Supercross", "AMA Supercross, Pro MX, SMX, WMX, Loretta Lynn's & Arenacross", lambda r: "Motocross" in r[7], "Motocross"),
        ("atv-racing", "ATV Racing", "ATVMX, GNCC, Mid-East, NYOA, WORCS & Baja", lambda r: "ATV Racing" in r[7], "ATV Racing"),
        ("enduro", "Enduro & Hare Scrambles", "ANEC National Enduro, Hard Enduro, US Sprint Enduro & NHHA", lambda r: any(s in ("National Enduro","Sprint Enduro","Hard Enduro","Hare & Hound","Regional Hare Scramble") for s in (r[12] or [])), "Motocross"),
        ("flat-track", "Flat Track (AFT)", "Progressive American Flat Track & Vintage Flat Track", lambda r: "Flat Track" in r[7], "Flat Track"),
    ]

    # 1. State hub pages (7)
    for st in top_states:
        s_rows = [r for r in races if r[5] == st]
        s_name = STATE_NAMES[st]
        v_cnt = len({r[3] for r in s_rows if r[3] in tc})
        c_cnt = sum(1 for r in s_rows if r[11] == 1)
        rel_path = f"races/{st.lower()}/index.html"
        canon_p = f"races/{st.lower()}/"
        desc = f"Browse all {len(s_rows)} confirmed 2027 dirt track, SxS, motocross, ATV & flat track events across {v_cnt} {s_name} venues — with streams, maps & offline trip tools."
        other_st = "".join(f'<a class="chip" href="../../races/{o.lower()}/">{STATE_NAMES[o]}</a>' for o in top_states if o != st)
        body = (
            f'<div class="hero"><h1>2027 {s_name} Dirt &amp; Off-Road Schedule</h1>'
            f'<p>{len(s_rows)} confirmed 2027 events across {v_cnt} venues in {s_name}, covering sprint cars, late models, modifieds, midgets, micros, SxS/UTV, motocross, enduro, ATV &amp; flat track.</p>'
            f'<div class="kpis"><div class="kpi"><strong>{len(s_rows)}</strong><span>2027 Dates</span></div><div class="kpi"><strong>{v_cnt}</strong><span>Venues</span></div><div class="kpi"><strong>{c_cnt}</strong><span>Marquee / Crown</span></div></div>'
            f'<div class="cta-row"><a class="btn" href="../../?state={st}">Open {st} in Interactive App</a><a class="btn btn-ghost" href="../../?tab=map&amp;state={st}">View {st} Map</a></div></div>'
            f'<h2>Confirmed 2027 {s_name} Events</h2>{render_table(s_rows, "../../", track_slugs)}'
            f'<h2>More Top States</h2><div class="links-grid">{other_st}</div>'
        )
        out_p = os.path.join(base_dir, rel_path)
        os.makedirs(os.path.dirname(out_p), exist_ok=True)
        with open(out_p, "w", encoding="utf-8") as f:
            f.write(page_shell(f"2027 {s_name} Dirt Track, MX, ATV & SxS Schedule | American Dirt™", desc, "../../", canon_p, [("Home", "/"), (f"{s_name} 2027", canon_p)], body))
        sitemap_urls.append((SITE + canon_p, "weekly", "0.85"))

    # 2. Division hub pages (7)
    for dslug, dname, dsub, pred, q_disc in divisions:
        d_rows = [r for r in races if pred(r)]
        v_cnt = len({r[3] for r in d_rows if r[3] in tc})
        r_cnt = len({r[5] for r in d_rows if r[5] and r[5] != "TBA"})
        rel_path = f"divisions/{dslug}/index.html"
        canon_p = f"divisions/{dslug}/"
        desc = f"Full 2027 {dname} schedule: {len(d_rows)} confirmed events across {v_cnt} venues & {r_cnt} states/regions ({dsub})."
        other_d = "".join(f'<a class="chip" href="../../divisions/{ds}/">{dn}</a>' for ds, dn, _, _, _ in divisions if ds != dslug)
        cal_slug = {
            "sxs-utv": "sxs-utv-2027.ics", "motocross-supercross": "motocross-2027.ics",
            "atv-racing": "atv-racing-2027.ics", "dirt-late-models": "dirt-late-models-2027.ics",
            "flat-track": "american-flat-track-2027.ics", "enduro": "anec-enduro-2027.ics",
        }.get(dslug, "all-2027.ics")
        body = (
            f'<div class="hero"><h1>2027 {dname} Schedule</h1>'
            f'<p>{html.escape(dsub)} — {len(d_rows)} confirmed dates across {v_cnt} venues and {r_cnt} states/regions.</p>'
            f'<div class="kpis"><div class="kpi"><strong>{len(d_rows)}</strong><span>2027 Dates</span></div><div class="kpi"><strong>{v_cnt}</strong><span>Venues</span></div><div class="kpi"><strong>{r_cnt}</strong><span>Regions</span></div></div>'
            f'<div class="cta-row"><a class="btn" href="../../?disc={urllib.parse.quote(q_disc)}">Filter {html.escape(dname)} in App</a>'
            f'<a class="btn btn-ghost" href="../../calendars/{cal_slug}">Subscribe .ics Feed</a></div></div>'
            f'<h2>2027 {html.escape(dname)} Events</h2>{render_table(d_rows, "../../", track_slugs)}'
            f'<h2>Browse Other Divisions</h2><div class="links-grid">{other_d}</div>'
        )
        out_p = os.path.join(base_dir, rel_path)
        os.makedirs(os.path.dirname(out_p), exist_ok=True)
        with open(out_p, "w", encoding="utf-8") as f:
            f.write(page_shell(f"2027 {dname} Schedule & Map | American Dirt™", desc, "../../", canon_p, [("Home", "/"), (dname, canon_p)], body))
        sitemap_urls.append((SITE + canon_p, "weekly", "0.85"))

    # 3. Top 20 marquee venue pages (with single-event SportsEvent JSON-LD on marquee/next featured event!)
    for vname in marquee_names:
        vslug = track_slugs[vname]
        v_rows = [r for r in races if r[3] == vname]
        if not v_rows:
            continue
        coords = tc[vname]
        info = ti.get(vname, {})
        city, st = v_rows[0][4], v_rows[0][5]
        s_full = STATE_NAMES.get(st, st)
        # Nearby marquee venues
        nearby = sorted(
            [(hav_mi(coords, tc[o]), o, track_slugs[o]) for o in marquee_names if o != vname],
            key=lambda x: x[0]
        )[:5]
        near_html = "".join(f'<a class="chip" href="../../tracks/{sl}/">{html.escape(o)} (~{mi} mi)</a>' for mi, o, sl in nearby)
        # Pick ONE marquee/featured event for valid single-event SportsEvent JSON-LD (no invented prices!)
        feat = next((r for r in v_rows if r[11] == 1), v_rows[0])
        sp_ld = {
            "@context": "https://schema.org",
            "@type": "SportsEvent",
            "name": feat[2],
            "startDate": feat[0],
            "endDate": feat[0],
            "eventStatus": "https://schema.org/EventScheduled",
            "image": [OG_IMG],
            "sport": feat[7],
            "location": {
                "@type": "Place",
                "name": vname,
                "address": {"@type": "PostalAddress", "addressLocality": city, "addressRegion": st, "addressCountry": "US"},
                "geo": {"@type": "GeoCoordinates", "latitude": coords[0], "longitude": coords[1]},
            },
            "organizer": {"@type": "Organization", "name": feat[6]},
            "url": f"{SITE}?event={feat[13]}",
        }
        rel_path = f"tracks/{vslug}/index.html"
        canon_p = f"tracks/{vslug}/"
        len_txt = f" • {info['length']}" if info.get("length") else ""
        web_btn = f'<a class="btn btn-ghost" href="{html.escape(info["website"])}" target="_blank" rel="noopener noreferrer">Official Site</a>' if info.get("website") else ""
        desc = f"All {len(v_rows)} confirmed 2027 events at {vname} ({city}, {st}{len_txt}) — dates, series, streaming, weather, radar & offline setup logs."
        body = (
            f'<div class="hero"><h1>{html.escape(vname)} — 2027 Schedule</h1>'
            f'<p>{html.escape(city)}, {html.escape(s_full)}{html.escape(len_txt)} • {len(v_rows)} confirmed 2027 event days. View live weather, radar, weekend swings, and save setups offline in Team Garage Pro.</p>'
            f'<div class="kpis"><div class="kpi"><strong>{len(v_rows)}</strong><span>2027 Dates</span></div><div class="kpi"><strong>{len({r[6] for r in v_rows})}</strong><span>Series</span></div><div class="kpi"><strong>{sum(1 for r in v_rows if r[11]==1)}</strong><span>Crown / Major</span></div></div>'
            f'<div class="cta-row"><a class="btn" href="../../?track={urllib.parse.quote(vname)}">Open Track, Weather &amp; Radar</a>{web_btn}'
            f'<a class="btn btn-ghost" href="https://www.google.com/maps/search/?api=1&amp;query={urllib.parse.quote(vname + " " + city + " " + st)}" target="_blank" rel="noopener noreferrer">Directions</a></div></div>'
            f'<h2>Confirmed 2027 Dates at {html.escape(vname)}</h2>{render_table(v_rows, "../../", track_slugs)}'
            f'<h2>Nearby Featured Venues</h2><div class="links-grid">{near_html}</div>'
        )
        out_p = os.path.join(base_dir, rel_path)
        os.makedirs(os.path.dirname(out_p), exist_ok=True)
        with open(out_p, "w", encoding="utf-8") as f:
            f.write(page_shell(f"2027 {vname} Schedule ({city}, {st}) | American Dirt™", desc, "../../", canon_p, [("Home", "/"), (s_full, f"races/{st.lower()}/") if st in top_states else ("Tracks", "?tab=tracks"), (vname, canon_p)], body, [sp_ld]))
        sitemap_urls.append((SITE + canon_p, "weekly", "0.8"))

    # 4. Three standalone working Pit Calculator SEO pages
    calcs = [
        (
            "quick-change-gear-calculator",
            "Quick-Change Gear Ratio & RPM Calculator (Sprint / Late Model)",
            "Free offline quick-change rear-end gear ratio and estimated MPH calculator for dirt sprint cars, late models, and modifieds.",
            """<div class="hero"><h1>Quick-Change Gear Ratio &amp; RPM Calculator</h1><p>Calculate exact final drive ratio and estimated straightaway MPH for 4.12, 4.86, or 3.78 ring &amp; pinion setups — plus instant +1 tooth comparisons.</p><div class="cta-row"><a class="btn" href="../../?tab=garage">Save Setups in Team Garage Pro</a></div></div>
<div class="calc-card"><div class="fgrid">
<div><label for="rp">Ring &amp; Pinion</label><select id="rp"><option value="4.12">4.12</option><option value="4.86">4.86</option><option value="3.78">3.78</option></select></div>
<div><label for="hi">High / Front Teeth</label><input type="number" id="hi" value="25" min="10" max="50"></div>
<div><label for="lo">Low / Rear Teeth</label><input type="number" id="lo" value="18" min="10" max="50"></div>
<div><label for="rpm">Engine RPM</label><input type="number" id="rpm" value="8400" step="100"></div>
<div><label for="circ">RR Tire Circumference (in)</label><input type="number" id="circ" value="105" step="0.25"></div>
</div><div class="out-grid" id="out"></div></div>""",
            """<script>
function run(){const rp=+document.getElementById("rp").value||4.12,hi=+document.getElementById("hi").value||25,lo=+document.getElementById("lo").value||18,rpm=+document.getElementById("rpm").value||8400,circ=+document.getElementById("circ").value||105;const rat=rp*(lo/hi),mph=(rpm*circ)/(rat*1056),up=(rpm*circ)/((rp*(lo/(hi+1)))*1056),dn=(rpm*circ)/((rp*((lo+1)/hi))*1056);document.getElementById("out").innerHTML=`<div class="out-box"><strong>${rat.toFixed(2)}</strong><span>Final Ratio</span></div><div class="out-box"><strong>${mph.toFixed(1)}</strong><span>Est. MPH</span></div><div class="out-box"><strong>${up.toFixed(1)}</strong><span>+1 Hi Tooth MPH</span></div><div class="out-box"><strong>${dn.toFixed(1)}</strong><span>+1 Lo Tooth MPH</span></div>`;}
["rp","hi","lo","rpm","circ"].forEach(id=>document.getElementById(id).addEventListener("input",run));run();
</script>"""
        ),
        (
            "tire-stagger-calculator",
            "Dirt Track Tire Stagger & Rollout Calculator",
            "Calculate rear tire stagger, diameter-to-circumference conversion, and target LR tire rollout for sprint cars, midgets, micros & late models.",
            """<div class="hero"><h1>Tire Stagger &amp; Rollout Calculator</h1><p>Measure RR and LR circumference to find exact stagger, convert tire diameter to circumference (π × D), and check the exact LR rollout needed for your target stagger.</p><div class="cta-row"><a class="btn" href="../../?tab=garage">Track Tires in Team Garage Pro</a></div></div>
<div class="calc-card"><div class="fgrid">
<div><label for="rr">RR Circumference (in)</label><input type="number" id="rr" value="105" step="0.25"></div>
<div><label for="lr">LR Circumference (in)</label><input type="number" id="lr" value="94.5" step="0.25"></div>
<div><label for="diam">Or RR Diameter (in)</label><input type="number" id="diam" placeholder="33.4" step="0.1"></div>
<div><label for="tgt">Target Stagger (in)</label><input type="number" id="tgt" value="11" step="0.25"></div>
</div><div class="out-grid" id="out"></div></div>""",
            """<script>
function run(){const dm=parseFloat(document.getElementById("diam").value),rr=(isFinite(dm)&&dm>0)?dm*Math.PI:(+document.getElementById("rr").value||0),lr=+document.getElementById("lr").value||0,tgt=+document.getElementById("tgt").value||0;document.getElementById("out").innerHTML=`<div class="out-box"><strong>${rr.toFixed(2)}"</strong><span>RR Circ</span></div><div class="out-box"><strong>${(rr-lr).toFixed(2)}"</strong><span>Rear Stagger</span></div><div class="out-box"><strong>${(rr-tgt).toFixed(2)}"</strong><span>LR Needed</span></div><div class="out-box"><strong>${(rr/Math.PI).toFixed(2)}"</strong><span>RR Diameter</span></div>`;}
["rr","lr","diam","tgt"].forEach(id=>document.getElementById(id).addEventListener("input",run));run();
</script>"""
        ),
        (
            "corner-weight-calculator",
            "Race Car Corner Weight, Cross % & Bite Calculator",
            "Free corner-scale calculator computing total weight, left %, rear %, cross weight %, and LR-minus-RR bite pounds.",
            """<div class="hero"><h1>Corner Weight, Cross % &amp; Bite Calculator</h1><p>Enter LF, RF, LR, and RR scale readings to compute total weight, left-side percentage, rear percentage, cross weight (wedge), and bite in pounds.</p><div class="cta-row"><a class="btn" href="../../?tab=garage">Log Scale Sheets in Team Garage Pro</a></div></div>
<div class="calc-card"><div class="fgrid">
<div><label for="lf">LF Weight (lb)</label><input type="number" id="lf" value="310" step="1"></div>
<div><label for="rf">RF Weight (lb)</label><input type="number" id="rf" value="325" step="1"></div>
<div><label for="lr">LR Weight (lb)</label><input type="number" id="lr" value="425" step="1"></div>
<div><label for="rr">RR Weight (lb)</label><input type="number" id="rr" value="335" step="1"></div>
</div><div class="out-grid" id="out"></div></div>""",
            """<script>
function run(){const lf=+document.getElementById("lf").value||0,rf=+document.getElementById("rf").value||0,lr=+document.getElementById("lr").value||0,rr=+document.getElementById("rr").value||0,tot=lf+rf+lr+rr;if(tot<=0){document.getElementById("out").innerHTML="";return;}const lp=((lf+lr)/tot*100),rp=((lr+rr)/tot*100),cp=((rf+lr)/tot*100),bite=lr-rr;document.getElementById("out").innerHTML=`<div class="out-box"><strong>${tot.toFixed(0)} lb</strong><span>Total Weight</span></div><div class="out-box"><strong>${lp.toFixed(1)}%</strong><span>Left %</span></div><div class="out-box"><strong>${rp.toFixed(1)}%</strong><span>Rear %</span></div><div class="out-box"><strong>${cp.toFixed(1)}%</strong><span>Cross (${bite>=0?"+":""}${bite.toFixed(0)} lb)</span></div>`;}
["lf","rf","lr","rr"].forEach(id=>document.getElementById(id).addEventListener("input",run));run();
</script>"""
        ),
    ]
    for cslug, ctitle, cdesc, cbody, cjs in calcs:
        canon_p = f"tools/{cslug}/"
        app_ld = {"@context": "https://schema.org", "@type": "WebApplication", "name": ctitle, "url": SITE + canon_p, "applicationCategory": "UtilitiesApplication", "operatingSystem": "All", "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"}}
        out_p = os.path.join(base_dir, canon_p, "index.html")
        os.makedirs(os.path.dirname(out_p), exist_ok=True)
        with open(out_p, "w", encoding="utf-8") as f:
            f.write(page_shell(f"{ctitle} | American Dirt™", cdesc, "../../", canon_p, [("Home", "/"), ("Pit Calculators", canon_p)], cbody, [app_ld], cjs))
        sitemap_urls.append((SITE + canon_p, "monthly", "0.9"))

    # 5. Unified sitemap.xml
    sm_lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for loc, freq, pri in sitemap_urls:
        sm_lines.append(f"  <url><loc>{loc}</loc><lastmod>{UPDATED}</lastmod><changefreq>{freq}</changefreq><priority>{pri}</priority></url>")
    sm_lines.append("</urlset>")
    with open(os.path.join(base_dir, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write("\n".join(sm_lines) + "\n")

    print(f"Generated 7 state hubs + 7 division hubs + {len(marquee_names)} venue pages + 3 Pit Calculators = {7+7+len(marquee_names)+3} SEO pages!")
    print(f"Updated sitemap.xml with {len(sitemap_urls)} URLs.")

if __name__ == "__main__":
    main()
