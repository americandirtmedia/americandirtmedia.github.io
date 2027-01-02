#!/usr/bin/env python3
"""Build a single self-contained standalone index.html from modular PWA files."""
import argparse, base64, io, json, os, re

STANDALONE_CAL_JS = 'function getCalFeedIndices(slug){\n  const out=[];\n  for(let i=0;i<RACES.length;i++){\n    const r=RACES[i],sr=String(r[6]||""),srl=sr.toLowerCase(),dc=String(r[7]||"");\n    let ok=false;\n    if(slug==="all-2027.ics")ok=true;\n    else if(slug==="world-of-outlaws-2027.ics")ok=(sr==="World of Outlaws"||sr==="World of Outlaws & USAC National");\n    else if(slug==="high-limit-2027.ics")ok=srl.includes("high limit");\n    else if(slug==="usac-national-2027.ics")ok=(srl.includes("usac national")&&!srl.includes("midget"));\n    else if(slug==="lucas-oil-late-models-2027.ics")ok=srl.includes("lucas oil late model");\n    else if(slug==="woo-late-models-2027.ics")ok=srl.includes("world of outlaws late models");\n    else if(slug==="super-dirtcar-2027.ics")ok=srl.includes("super dirtcar");\n    else if(slug==="stss-2027.ics")ok=srl.includes("short track super series");\n    else if(slug==="ama-supercross-2027.ics")ok=srl.includes("supercross");\n    else if(slug==="ama-pro-motocross-2027.ics")ok=srl.includes("ama pro motocross");\n    else if(slug==="anec-enduro-2027.ics")ok=srl.includes("anec");\n    else if(slug==="gncc-2027.ics")ok=srl.includes("gncc");\n    else if(slug==="atvmx-2027.ics")ok=srl.includes("atvmx");\n    else if(slug==="champ-off-road-sxs-2027.ics")ok=srl.includes("championship off-road");\n    else if(slug==="american-flat-track-2027.ics")ok=srl.includes("american flat track");\n    else if(slug==="sxs-utv-2027.ics")ok=dc.includes("SxS / UTV");\n    else if(slug==="motocross-2027.ics")ok=dc.includes("Motocross");\n    else if(slug==="atv-racing-2027.ics")ok=dc.includes("ATV Racing");\n    else if(slug==="dirt-late-models-2027.ics")ok=dc.includes("Late Models");\n    if(ok)out.push(i);\n  }\n  return out;\n}\nfunction openCalSubSheet(){\n  closeSheet("menu-sheet");\n  const box=$("cal-sub-list");\n  if(box){\n    box.innerHTML=CAL_FEEDS.map(f=>{\n      const cnt=getCalFeedIndices(f.slug).length;\n      return `<div class="calsub-row"><div style="min-width:0;flex:1;"><div style="font-size:13px;font-weight:800;color:var(--text);">${esc(f.name)}</div><div style="font-size:11px;color:var(--muted);">${esc(f.desc)} • ${cnt.toLocaleString()} events</div></div><div class="calsub-btns"><button type="button" class="gbtn-sm" data-dl-cal="${esc(f.slug)}">Download .ics</button></div></div>`;\n    }).join("");\n  }\n  trackEvent("/event/open-cal-feeds","Calendar Feeds",{gaEvent:"open_cal_feeds"});\n  openSheet("cal-sub-sheet");\n}\nif($("cal-sub-list"))$("cal-sub-list").addEventListener("click",(e)=>{\n  const b=e.target.closest("[data-dl-cal]");\n  if(!b)return;\n  const slug=b.dataset.dlCal;\n  const idxs=getCalFeedIndices(slug);\n  if(!idxs.length){showToast("No matching events found");return;}\n  downloadICS(idxs,slug);\n});\n'

def encode_png_data_uri(path, size=None, colors=128):
    raw = open(path, "rb").read()
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(raw)).convert("RGBA")
        if size:
            im = im.resize(size, Image.Resampling.LANCZOS)
        im_q = im.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
        buf = io.BytesIO()
        im_q.save(buf, format="PNG", optimize=True)
        raw = buf.getvalue()
    except Exception:
        pass
    return "data:image/png;base64," + base64.b64encode(raw).decode("ascii")

def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ap = argparse.ArgumentParser()
    ap.add_argument("--output", default=os.path.join(base_dir, "dist", "standalone-index.html"))
    args = ap.parse_args()
    html = open(os.path.join(base_dir, "index.html"), "r", encoding="utf-8").read()
    css = open(os.path.join(base_dir, "app.css"), "r", encoding="utf-8").read()
    js = open(os.path.join(base_dir, "app.js"), "r", encoding="utf-8").read()
    gjs = open(os.path.join(base_dir, "garage.js"), "r", encoding="utf-8").read()
    rdata = json.load(open(os.path.join(base_dir, "races.json"), "r", encoding="utf-8"))
    logo_uri = encode_png_data_uri(os.path.join(base_dir, "logo.png"), (160, 160), 128)
    fav_uri = encode_png_data_uri(os.path.join(base_dir, "icon-192.png"), (64, 64), 64)
    html = html.replace('src="logo.png"', f'src="{logo_uri}"')
    html = re.sub(r'<link rel="icon"[^>]+href="icon-192\.png">', f'<link rel="icon" type="image/png" href="{fav_uri}">', html, count=1)
    js = js.replace(
        'const brandLogoImg=new Image();brandLogoImg.crossOrigin="anonymous";let brandLogoReady=false;brandLogoImg.onload=()=>{brandLogoReady=true;};brandLogoImg.src="logo.png";',
        f'const brandLogoImg=new Image();let brandLogoReady=false;brandLogoImg.onload=()=>{{brandLogoReady=true;}};brandLogoImg.src="{logo_uri}";',
        1
    )
    html = html.replace('<h2 id="cal-sub-sheet-title">Live Calendar Feeds</h2>', '<h2 id="cal-sub-sheet-title">Downloadable Calendar Feeds</h2>', 1)
    html = html.replace('id="cal-sub-desc">Subscribe once — updates automatically when schedules change<', 'id="cal-sub-desc">Generated instantly on your device — works offline<', 1)
    html = re.sub(r'<p id="cal-sub-help"[^>]*>[\s\S]*?</p>', '<p id="cal-sub-help" style="font-size:12.5px;color:var(--text-2);margin-bottom:10px;line-height:1.45;">Tap <strong>Download .ics</strong> on any series or class below to import straight into Apple, Google, or Outlook Calendar — generated right on your device (works offline too!).</p>', html, count=1)
    html = html.replace('<span>19 live webcal:// subscriptions</span>', '<span>19 downloadable .ics feeds</span>', 1)
    html = html.replace('<strong>Subscribe Calendar Feeds (webcal://)</strong><span>19 auto-updating .ics feeds for Apple, Google &amp; Outlook calendars</span>', '<strong>Download Calendar Feeds (.ics)</strong><span>19 series &amp; class .ics calendars generated instantly offline</span>', 1)
    html = html.replace('>Live webcal:// Feeds</button>', '>Calendar Feeds (.ics)</button>', 1)
    s = js.find("function openCalSubSheet(){")
    e = js.find('if($("m-calendars"))')
    assert s > 0 and e > s
    js = js[:s] + STANDALONE_CAL_JS + js[e:]
    html = re.sub(r"<noscript>[\s\S]*?</noscript>", f'<noscript><div style="max-width:720px;margin:24px auto;padding:20px;background:#0e131d;color:#f8fafc;border:1px solid #f5b700;border-radius:12px;font-family:sans-serif;"><h1>American Dirt™ — 2027 Race Finder &amp; Team Garage</h1><p>Please enable JavaScript to browse all {len(rdata["races"]):,} confirmed 2027 dirt oval, SxS/UTV, Motocross, Enduro, ATV &amp; Flat Track events across {len(rdata["trackCoords"])} venues and use the offline Team Garage Pro suite.</p></div></noscript>', html, count=1)
    races_safe = json.dumps(rdata, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    html = re.sub(r'<link rel="stylesheet" href="app\.css(?:\?v=\d+)?">', lambda _: "<style>\n" + css + "\n</style>", html, count=1)
    html = re.sub(r'<script src="app\.js(?:\?v=\d+)?"></script>', lambda _: "<script>\nwindow.__SINGLE_FILE__=true;\nwindow.__INLINE_DATA__=" + races_safe + ";\n</script>\n<script>\n" + js + "\n</script>", html, count=1)
    html = re.sub(r'<script src="garage\.js(?:\?v=\d+)?"></script>', lambda _: "<script>\n" + gjs + "\n</script>", html, count=1)
    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"Built standalone single-file HTML: {args.output} ({os.path.getsize(args.output):,} B)")

if __name__ == "__main__":
    main()
