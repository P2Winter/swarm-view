"""Read-only activity adapters. Only explicit display fields go into a snapshot."""

import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing

_SALT = secrets.token_bytes(16)
QUIET = 15 * 60
RECENT = 60 * 60
ACTIONS = {
    "fileChange": "File edit finished",
    "imageGeneration": "Image generation ended",
    "webSearch": "Search finished",
    "collabAgentToolCall": "Team update",
}


def alias(raw):
    if not raw:
        return ""
    return hashlib.blake2s(str(raw).encode(), digest_size=6, key=_SALT).hexdigest()


def clean(value):
    return " ".join(re.sub(r"[^\w +.&’()-]", " ", str(value or "")).split())[:40]


def project(cwd, display=None):
    path = PureWindowsPath(cwd) if "\\" in cwd else Path(cwd)
    if display and clean(display):
        return clean(display)
    name = clean(path.name)
    if (
        not name
        or re.fullmatch(r"\d{4}-\d{2}-\d{2}", path.parent.name)
        or path.name == Path.home().name
    ):
        return "Workspace " + alias(cwd)[:4].upper()
    return name


def entry(uid, parent, app, area, name, role, state, last, agent=False):
    return dict(
        id=alias(uid),
        parent=alias(parent),
        app=app,
        project=area,
        name=clean(name) or app,
        role=clean(role),
        agent=bool(agent or parent),
        state=state,
        last=int(last),
    )


def database(folder, prefix):
    choices = [
        p for p in folder.glob(prefix + "_*.sqlite") if p.stem.split("_")[-1].isdigit()
    ]
    if not choices:
        raise FileNotFoundError(prefix)
    path = max(choices, key=lambda p: int(p.stem.split("_")[-1]))
    con = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.25)
    con.execute("PRAGMA query_only=ON")
    return con


def codex(folder, now):
    rows = {}
    events = []
    with (
        closing(database(folder, "state")) as a,
        closing(database(folder, "thread_history")) as b,
    ):
        records = a.execute(
            """
            SELECT t.id,t.cwd,t.agent_path,t.agent_nickname,t.updated_at_ms,
                   e.parent_thread_id,t.thread_source,p.name
            FROM threads t LEFT JOIN thread_spawn_edges e ON e.child_thread_id=t.id
            LEFT JOIN projects p ON p.id=t.project_id
            WHERE t.archived=0 AND t.updated_at_ms>=?
              AND coalesce(t.thread_source,'user') NOT IN ('guardian_review','memory_consolidation')
            ORDER BY t.updated_at_ms DESC
        """,
            ((now - RECENT) * 1000,),
        )
        for uid, cwd, path, nick, updated, parent, kind, pr in records:
            row = b.execute(
                """SELECT turn_id,status,started_at,completed_at FROM thread_turns
                            WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1""",
                (uid,),
            ).fetchone()
            if not row:
                continue
            turn, state, start, end = row
            last = max(int(updated / 1000), end or 0, start or 0)
            role = (path or "").rsplit("/", 1)[-1]
            child = bool(parent or kind == "subagent" or role)
            status = {"inProgress": "working", "completed": "done"}.get(
                state, "stopped"
            )
            if status == "working" and now - last > QUIET:
                status = "quiet"
            label = (
                (nick or role or "Agent")
                if child
                else ("Automation" if kind == "automation" else "Codex")
            )
            item = entry(
                uid,
                parent,
                "Codex",
                project(cwd or "", pr),
                label,
                role,
                status,
                min(last, now),
                child,
            )
            rows[item["id"]] = item
            if start and 0 <= now - start < 20:
                events.append(
                    [start, item["id"], "Agent started" if child else "Turn started", 2]
                )
            if last < now - 90:
                continue
            # The projection intentionally excludes all messages, paths and tool arguments.
            for typ, stamp in b.execute(
                """SELECT item_type,completed_at_ms FROM thread_items
                    WHERE thread_id=? AND turn_id=? ORDER BY rollout_ordinal DESC LIMIT 12""",
                (uid, turn),
            ):
                if stamp and 0 <= now - stamp // 1000 < 60 and typ in ACTIONS:
                    events.append([stamp // 1000, item["id"], ACTIONS[typ], 2])
        for item in rows.values():
            current = item
            visited = set()
            while current["parent"] in rows and current["id"] not in visited:
                visited.add(current["id"])
                current = rows[current["parent"]]
            item["project"] = current["project"]
    return list(rows.values()), events


def alive(pid):
    if not 0 < pid < 2**31:
        return False
    if os.name != "nt":
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return False
        except PermissionError:
            return True
        return True
    import ctypes
    from ctypes import wintypes

    k = ctypes.windll.kernel32
    k.OpenProcess.restype = wintypes.HANDLE
    handle = k.OpenProcess(0x1000, False, pid)
    if not handle:
        return False
    try:
        code = wintypes.DWORD()
        return (
            bool(k.GetExitCodeProcess(wintypes.HANDLE(handle), ctypes.byref(code)))
            and code.value == 259
        )
    finally:
        k.CloseHandle(wintypes.HANDLE(handle))


def metadata(path):
    with path.open("rb") as f:
        info = json.loads(f.read(65536))
        if not isinstance(info, dict):
            raise ValueError
        return info


def children(path, sid, area, now):
    folder = path.with_suffix("") / "subagents"
    for p in folder.glob("*.jsonl"):
        try:
            stamp = int(p.stat().st_mtime)
            if now - stamp > QUIET:
                continue
            meta = p.with_suffix(".meta.json")
            info = metadata(meta) if meta.is_file() else {}
            finished = info.get("finished") is True
            name = str(info.get("agentType") or "Agent").replace("-", " ").title()
            state = "done" if finished else "working" if now - stamp < 240 else "quiet"
            yield entry(
                sid + p.stem,
                sid,
                "Claude",
                area,
                name,
                "",
                state,
                min(now, stamp),
                True,
            )
        except (OSError, ValueError):
            continue


def claude(folder, now):
    sessions = folder / "sessions"
    if not sessions.is_dir():
        raise FileNotFoundError
    found = {}
    for p in sessions.glob("*.json"):
        try:
            info = metadata(p)
            if not alive(int(info["pid"])):
                continue
            sid = info["sessionId"]
            if not re.fullmatch("[a-zA-Z0-9-]{5,80}", sid):
                continue
            last = int((info.get("updatedAt") or info.get("startedAt") or 0) / 1000)
            status = info.get("status")
            if status == "idle" and now - last > RECENT:
                continue
            cwd = info.get("cwd") or ""
            area = project(cwd)
            path = (
                folder
                / "projects"
                / re.sub("[^a-zA-Z0-9]", "-", cwd)
                / (sid + ".jsonl")
            )
            if not path.is_file():
                path = next((folder / "projects").glob("*/" + sid + ".jsonl"), None)
            if path:
                last = max(last, int(path.stat().st_mtime))
            if now - last > RECENT:
                continue
            state = (
                "working"
                if status in ("busy", "running", "working", "active")
                else "idle"
                if status == "idle"
                else "waiting"
            )
            if state == "working" and now - last > QUIET:
                state = "quiet"
            item = entry(sid, "", "Claude", area, "Claude", "", state, min(last, now))
            found[item["id"]] = item
            if path:
                for sub in children(path, sid, area, now):
                    found[sub["id"]] = sub
        except (OSError, ValueError, TypeError, KeyError):
            continue
    return list(found.values()), []


class Monitor:
    def __init__(self, private=False):
        self.private = private
        self.adapters = {
            "Codex": (
                codex,
                Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex"),
            ),
            "Claude": (
                claude,
                Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude"),
            ),
        }
        self.previous = {}
        self.lock = threading.Lock()
        self.last = 0
        self.body = None

    def snapshot(self):
        with self.lock:
            if self.body is None or time.monotonic() - self.last >= 3:
                self.body = json.dumps(self.scan(), separators=(",", ":")).encode()
                self.last = time.monotonic()
            return self.body

    def scan(self):
        now = int(time.time())
        rows = []
        notes = []
        ok = []
        issues = []
        for key, (adapter, folder) in self.adapters.items():
            try:
                batch, updates = adapter(folder, now)
                ok.append(key)
                rows.extend(batch)
                notes.extend(updates)
            except FileNotFoundError:
                pass
            except (sqlite3.Error, OSError, ValueError, TypeError, KeyError):
                issues.append(key + " source unavailable")
        for r in rows:
            before = self.previous.get(r["id"])
            if before == "working" and r["state"] in ("done", "idle", "stopped"):
                action = (
                    "Turn stopped"
                    if r["state"] == "stopped"
                    else "Agent finished"
                    if r["agent"]
                    else "Turn finished"
                )
                notes.append([now, r["id"], action, 4])
            elif (
                not before
                and r["app"] == "Claude"
                and r["state"] == "working"
                and self.previous
            ):
                notes.append(
                    [
                        now,
                        r["id"],
                        "Agent joined" if r["agent"] else "Session active",
                        2,
                    ]
                )
            if self.private:
                r["project"] = "Project " + alias(r["project"])[:4].upper()
                r["name"] = ("Agent " if r["agent"] else "Session ") + r["id"][
                    :4
                ].upper()
                r["role"] = ""
        self.previous = {r["id"]: r["state"] for r in rows}
        return dict(
            now=now,
            ok=ok,
            rows=rows,
            issues=issues,
            notes=sorted(notes, reverse=True)[:80],
        )
