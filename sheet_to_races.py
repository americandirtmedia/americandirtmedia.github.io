#!/usr/bin/env python3
"""
Google Sheet / Excel -> validated races.json builder for American Dirt™ v28.

Usage:
  1. Export your Google Sheet as CSV (File -> Download -> Comma Separated Values).
  2. Run:
       python3 tools/sheet_to_races.py --input path/to/races_sheet.csv \
         --existing races.json --output races.json --updated 2026-12-27 \
         --changelog "Updated 2027 schedules"

Columns supported:
  isoDate,dateLabel,eventName,track,city,state,series,discipline,surface,
  broadcast,note,isCrown,subClasses,id,status,watchUrl,ticketUrl,groupId,
  eventTitle,lat,lon
"""
import argparse, csv, datetime, json, os, re

def make_stable_id(iso, track, event_name, series, used):
    ymd = iso.replace("-", "")[2:]
    raw = f"{iso}|{track}|{event_name}|{series}".encode("utf-8")
    h = 2166136261
    for b in raw:
        h ^= b
        h = (h * 16777619) & 0xFFFFFFFF
    hx = f"{h:08x}"[:4]
    cand = f"{ymd}-{hx}"
    c = 1
    while cand in used:
        cand = f"{ymd}-{hx}{c}"
        c += 1
    used.add(cand)
    return cand

def auto_date_label(iso):
    d = datetime.date.fromisoformat(iso)
    return f"{d.strftime('%a')}, {d.strftime('%b')} {d.day}"

def load_rows(path):
    if path.lower().endswith(".xlsx"):
        import openpyxl
        wb = openpyxl.load_workbook(path, data_only=True)
        ws = wb.active
        it = ws.iter_rows(values_only=True)
        headers = [str(h or "").strip() for h in next(it)]
        return [dict(zip(headers, ["" if v is None else str(v).strip() for v in row])) for row in it if any(row)]
    with open(path, "r", encoding="utf-8-sig", newline="") as f:
        return [{k.strip(): (v or "").strip() for k, v in row.items() if k} for row in csv.DictReader(f)]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True, help="CSV or XLSX exported from Google Sheets")
    ap.add_argument("--existing", default="races.json", help="Existing races.json (to keep trackCoords/trackInfo/announcements)")
    ap.add_argument("--output", default="races.json", help="Output JSON path")
    ap.add_argument("--updated", default=datetime.date.today().isoformat())
    ap.add_argument("--changelog", default="")
    args = ap.parse_args()

    base = {"trackCoords": {}, "trackInfo": {}, "announcements": []}
    if args.existing and os.path.exists(args.existing):
        base = json.load(open(args.existing, "r", encoding="utf-8"))

    rows = load_rows(args.input)
    tc = dict(base.get("trackCoords", {}))
    used_ids = set()
    out_races = []
    warnings = []
    seen_keys = set()

    for idx, r in enumerate(rows, start=2):
        iso = r.get("isoDate", "").strip()
        track = r.get("track", "").strip()
        event = r.get("eventName", "").strip()
        if not iso or not track or not event:
            warnings.append(f"Row {idx}: skipped (missing isoDate/track/eventName)")
            continue
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", iso):
            warnings.append(f"Row {idx}: bad isoDate {iso!r}")
            continue
        key = (iso, track, event)
        if key in seen_keys:
            warnings.append(f"Row {idx}: duplicate skipped {key}")
            continue
        seen_keys.add(key)

        city = r.get("city", "").strip()
        state = r.get("state", "").strip().upper()
        series = r.get("series", "").strip()
        disc = r.get("discipline", "").strip()
        surface = r.get("surface", "Dirt").strip() or "Dirt"
        bc = r.get("broadcast", "").strip()
        note = r.get("note", "").strip()
        is_crown = 1 if str(r.get("isCrown", "0")).strip().lower() in ("1", "true", "yes", "y") else 0
        subs_raw = r.get("subClasses", "").strip()
        subs = [s.strip() for s in subs_raw.split("|") if s.strip()] if subs_raw else []
        dlabel = r.get("dateLabel", "").strip() or auto_date_label(iso)
        rid = r.get("id", "").strip()
        if not rid or rid in used_ids:
            rid = make_stable_id(iso, track, event, series, used_ids)
        else:
            used_ids.add(rid)

        lat, lon = r.get("lat", "").strip(), r.get("lon", "").strip()
        if lat and lon:
            try:
                tc[track] = [round(float(lat), 4), round(float(lon), 4)]
            except ValueError:
                warnings.append(f"Row {idx}: invalid lat/lon for {track}")
        elif track not in tc and not re.search(r"Venue TB[AD]", track, re.I):
            warnings.append(f"Row {idx}: missing trackCoords for {track!r} (add lat/lon columns)")

        entry = [iso, dlabel, event, track, city, state, series, disc, surface, bc, note, is_crown, subs, rid]
        status = r.get("status", "").strip().lower()
        watch_url = r.get("watchUrl", "").strip()
        ticket_url = r.get("ticketUrl", "").strip()
        group_id = r.get("groupId", "").strip()
        event_title = r.get("eventTitle", "").strip()
        if group_id or event_title:
            entry.extend([status or "scheduled", watch_url, ticket_url, group_id, event_title])
        elif status or watch_url or ticket_url:
            entry.extend([status or "scheduled", watch_url, ticket_url])
        out_races.append(entry)

    out_races.sort(key=lambda x: x[0])
    payload = {
        "copyright": base.get("copyright", "© 2026-2027 American Dirt™ (American Dirt Media). All Rights Reserved."),
        "version": 28,
        "updated": args.updated,
        "changelog": args.changelog or base.get("changelog", ""),
        "schema": [
            "isoDate","dateLabel","eventName","track","city","state","series",
            "discipline","surface","broadcast","note","isCrown","subClasses",
            "id","status?","watchUrl?","ticketUrl?","groupId?","eventTitle?"
        ],
        "races": out_races,
        "trackCoords": dict(sorted(tc.items())),
        "announcements": base.get("announcements", []),
        "trackInfo": base.get("trackInfo", {}),
    }
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    states = sorted({x[5] for x in out_races if x[5] and x[5] != "TBA"})
    print(f"Wrote {args.output}: {len(out_races)} nights, {len(tc)} tracks, {len(states)} states.")
    for w in warnings[:25]:
        print("  WARN:", w)
    if len(warnings) > 25:
        print(f"  ... ({len(warnings)-25} more warnings)")

if __name__ == "__main__":
    main()
