#!/usr/bin/env python3
"""Generate auto-updating static .ics (webcal://) subscription feeds from races.json."""
import datetime, json, os

SITE_URL = "https://americandirtmedia.github.io/"

def esc_ics(s):
    return str(s or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")

def add_day(iso):
    return (datetime.date.fromisoformat(iso) + datetime.timedelta(days=1)).strftime("%Y%m%d")

def write_ics(path, cal_name, cal_desc, rows):
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//American Dirt//2027 Race Finder//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{esc_ics(cal_name)}",
        f"X-WR-CALDESC:{esc_ics(cal_desc)}",
        "REFRESH-INTERVAL;VALUE=DURATION:P1D",
        "X-PUBLISHED-TTL:P1D",
    ]
    for r in rows:
        iso, _, ev_name, trk, city, state, series, disc, surface, bc, note, is_crown = r[:12]
        rid = r[13] if len(r) > 13 else f"{iso}-{trk}"
        status_raw = (r[14] if len(r) > 14 else "scheduled").lower()
        ics_status = "CANCELLED" if status_raw == "rainout" else ("TENTATIVE" if status_raw == "postponed" else "CONFIRMED")
        dt_s = iso.replace("-", "")
        dt_e = add_day(iso)
        loc = "Location TBA" if state == "TBA" else f"{trk}, {city}, {state}"
        desc_parts = [f"{series} ({disc})"]
        if bc: desc_parts.append(f"Watch: {bc}")
        if note: desc_parts.append(note)
        desc_parts.append(f"{SITE_URL}?event={rid}")
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:ad-{esc_ics(rid)}@americandirtmedia.github.io",
            f"DTSTAMP:{now}",
            f"DTSTART;VALUE=DATE:{dt_s}",
            f"DTEND;VALUE=DATE:{dt_e}",
            f"STATUS:{ics_status}",
            f"SUMMARY:{esc_ics(ev_name + ' — ' + trk)}",
            f"LOCATION:{esc_ics(loc)}",
            f"DESCRIPTION:{esc_ics(' | '.join(desc_parts))}",
            f"URL:{SITE_URL}?event={esc_ics(rid)}",
            "BEGIN:VALARM",
            "ACTION:DISPLAY",
            "DESCRIPTION:Race Day Tomorrow!",
            "TRIGGER:-P1D",
            "END:VALARM",
            "END:VEVENT",
        ])
    lines.append("END:VCALENDAR")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write("\r\n".join(lines) + "\r\n")

def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    data = json.load(open(os.path.join(base_dir, "races.json"), "r", encoding="utf-8"))
    races = data["races"]
    out_dir = os.path.join(base_dir, "calendars")
    os.makedirs(out_dir, exist_ok=True)

    feeds = [
        ("all-2027.ics", "American Dirt — All 2027", "All confirmed 2027 Dirt Oval, SxS, MX, Enduro, ATV & AFT events", lambda r: True),
        ("world-of-outlaws-2027.ics", "WoO Sprint Cars 2027", "World of Outlaws 410 Winged Sprint Cars", lambda r: r[6] in ("World of Outlaws", "World of Outlaws & USAC National")),
        ("high-limit-2027.ics", "High Limit Racing 2027", "High Limit 410 Winged Sprint Cars", lambda r: "high limit" in r[6].lower()),
        ("usac-national-2027.ics", "USAC National Sprints 2027", "USAC National 410 Non-Wing Sprint Cars", lambda r: "usac national" in r[6].lower() and "midget" not in r[6].lower()),
        ("lucas-oil-late-models-2027.ics", "Lucas Oil Late Models 2027", "Lucas Oil Late Model Dirt Series", lambda r: "lucas oil late model" in r[6].lower()),
        ("woo-late-models-2027.ics", "WoO Late Models 2027", "World of Outlaws Late Model Series", lambda r: "world of outlaws late models" in r[6].lower()),
        ("super-dirtcar-2027.ics", "Super DIRTcar Series 2027", "Big Block Modified Tour", lambda r: "super dirtcar" in r[6].lower()),
        ("stss-2027.ics", "STSS Modifieds 2027", "Short Track Super Series", lambda r: "short track super series" in r[6].lower()),
        ("ama-supercross-2027.ics", "AMA Supercross 2027", "17-Round Monster Energy AMA Supercross", lambda r: "supercross" in r[6].lower()),
        ("ama-pro-motocross-2027.ics", "AMA Pro Motocross 2027", "11-Round Outdoor Pro Motocross", lambda r: "ama pro motocross" in r[6].lower()),
        ("anec-enduro-2027.ics", "ANEC National Enduro 2027", "American National Enduro Championship", lambda r: "anec" in r[6].lower()),
        ("gncc-2027.ics", "GNCC Racing 2027", "13-Round ATV & Bike Cross Country", lambda r: "gncc" in r[6].lower()),
        ("atvmx-2027.ics", "ATVMX Nationals 2027", "AMA ATV Motocross National Championship", lambda r: "atvmx" in r[6].lower()),
        ("champ-off-road-sxs-2027.ics", "Champ Off-Road SxS 2027", "AMSOIL Championship Off-Road (SxS/UTV)", lambda r: "championship off-road" in r[6].lower()),
        ("american-flat-track-2027.ics", "American Flat Track 2027", "16-Round Progressive AFT Schedule", lambda r: "american flat track" in r[6].lower()),
        ("sxs-utv-2027.ics", "All SxS / UTV 2027", "Short course, desert, ULTRA4 & Baja SxS/UTV", lambda r: "SxS / UTV" in r[7]),
        ("motocross-2027.ics", "All Motocross / SX / Enduro 2027", "Supercross, Pro MX, SMX, WMX, Loretta's, ANEC & Hard Enduro", lambda r: "Motocross" in r[7]),
        ("atv-racing-2027.ics", "All ATV Racing 2027", "ATVMX, GNCC, Mid-East, NYOA, WORCS & Baja", lambda r: "ATV Racing" in r[7]),
        ("dirt-late-models-2027.ics", "All Dirt Late Models 2027", "Super & Crate Dirt Late Models", lambda r: "Late Models" in r[7]),
    ]
    for slug, nm, desc, fn in feeds:
        rows = [r for r in races if fn(r)]
        write_ics(os.path.join(out_dir, slug), nm, desc, rows)
        print(f"  {slug:36s} {len(rows):4d} events")

if __name__ == "__main__":
    main()
