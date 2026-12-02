"""Records of an experiment from the server into a folder, laid out as the app lays them out, ready for export.py.

    python radar/fetch.py full-experiment            # into radar/fetched/full-experiment
    python radar/fetch.py full-experiment <folder>
    python radar/fetch.py tenki                      # both rounds: tenki-1-kyotsu2025, tenki-2-kyotsu2026, ...
    python radar/export.py <folder>

Brings the typing sessions of that experiment (typing_<session>.json / .events.jsonl), the radar frames the app
sent for them (radar_<session>.bin / .json), and every resting measurement timed with the stopwatch together with
the recording it was timed in (rest_<stamp>.json, radar_<stamp>.bin / .json). What the folder already holds is
not fetched again.

The app sends frames only for experiments marked "raw" in server/experiments.json. On the server they lie in
the storage bucket `radar` as gzipped pieces of a minute each, <recording>/<byte offset>.bin.gz, which this puts
back end to end; <recording>/meta.json comes last, so a recording without it is still on its way.
"""
import gzip
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

REPO = Path(__file__).parent.parent
_cfg = (REPO / "public/shared/config.js").read_text(encoding="utf-8")
URL, KEY = (re.search(rf"{k}:\s*'([^']*)'", _cfg)[1].rstrip("/") for k in ("url", "key"))


def call(path, body=None):
    """GET, or POST of a JSON body -> the answer's bytes."""
    req = urllib.request.Request(URL + path, data=None if body is None else json.dumps(body).encode(), headers={"apikey": KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def rows(table, query):
    """Every row of a table query (PostgREST returns at most 1000 a request)."""
    out = []
    while True:
        page = json.loads(call(f"/rest/v1/{table}?{query}&limit=1000&offset={len(out)}"))
        out += page
        if len(page) < 1000:
            return out


def stored(prefix):
    """Names directly under `prefix` in the bucket (files, and folders one level down)."""
    out = []
    while True:
        page = json.loads(call("/storage/v1/object/list/radar", {"prefix": prefix, "limit": 1000, "offset": len(out), "sortBy": {"column": "name", "order": "asc"}}))
        out += [o["name"] for o in page]
        if len(page) < 1000:
            return out


def stored_file(key):
    return call("/storage/v1/object/radar/" + urllib.parse.quote(key))


def typing(folder, s):
    sid = s["session_id"]
    if (folder / f"typing_{sid}.events.jsonl").exists():
        return False
    events = [r["ev"] for r in rows("events", f"session_id=eq.{sid}&select=seq,ev&order=seq.asc")]
    syncs = [r["data"] for r in rows("syncs", f"session_id=eq.{sid}&select=id,data&order=id.asc")]
    meta = {"sessionId": sid, "expId": s["exp_id"], "participantId": s["participant_id"], "createdAt": s["created_at"], "startedAt": s["started_at"], "endedAt": s["ended_at"],
            "sourceText": s["source_text"], "finalText": s["final_text"], "userAgent": s["user_agent"], "backend": "supabase", "syncs": syncs}
    (folder / f"typing_{sid}.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    (folder / f"typing_{sid}.events.jsonl").write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events), encoding="utf-8")
    return True


def recording(folder, name):
    """-> what happened: 'had', 'fetched <MB>', 'none' (the app sent nothing for it) or 'on its way' (not all there yet)."""
    if (folder / f"radar_{name}.bin").exists() and (folder / f"radar_{name}.json").exists():
        return "had"
    names = stored(name + "/")
    pieces = sorted(n for n in names if n.endswith(".bin.gz"))
    if not names:
        return "none"
    if "meta.json" not in names:
        return f"on its way ({len(pieces)} minutes there so far)"
    part = folder / f"radar_{name}.bin.part"
    with open(part, "wb") as out:
        for n in pieces:
            if int(n.split(".")[0]) != out.tell():
                raise ValueError(f"{name}: a piece is missing before {n}")
            out.write(gzip.decompress(stored_file(f"{name}/{n}")))
        size = out.tell()
    part.replace(folder / f"radar_{name}.bin")
    (folder / f"radar_{name}.json").write_bytes(stored_file(f"{name}/meta.json"))
    return f"fetched {size / 1e6:.0f} MB"


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    exp = sys.argv[1]
    folder = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).parent / "fetched" / exp
    folder.mkdir(parents=True, exist_ok=True)
    q = urllib.parse.quote(exp)  # an experiment run in rounds is recorded as <exp>-<round>-<text>
    sessions = rows("sessions", f"or=(exp_id.eq.{q},exp_id.like.{q}-*)&select=*&order=created_at.asc")
    for s in sessions:
        new = typing(folder, s)
        print(f"{s['session_id']}: typing {'fetched' if new else 'had'}, frames {recording(folder, s['session_id'])}")
    try:
        top = stored("")
    except urllib.error.HTTPError as e:
        sys.exit(f"the storage bucket `radar` cannot be listed ({e.code}): run supabase/schema.sql in the project's SQL editor")
    for n in stored("rest/"):
        if n.endswith(".json") and not (folder / f"rest_{n}").exists():
            (folder / f"rest_{n}").write_bytes(stored_file("rest/" + n))
            print(f"rest_{n}: fetched")
    for name in top:
        if re.fullmatch(r"\d{8}-\d{6}", name):  # a recording made on the first screen: it holds a resting measurement
            print(f"{name}: frames {recording(folder, name)}")
    print(f"{len(sessions)} sessions of {exp} -> {folder}")


if __name__ == "__main__":
    main()
