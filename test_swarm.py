"""Run with python -B -m unittest. Uses only artificial data and loopback."""

import http.client
import json
import os
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory
import threading
import time
import unittest

from activity import Monitor, codex
from swarm import create_server


class ActivityTests(unittest.TestCase):
    def setUp(self):
        d = TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.home = Path(d.name)
        self.now = int(time.time())
        a = sqlite3.connect(self.home / "state_7.sqlite")
        a.executescript("""
        CREATE TABLE threads(id,cwd,agent_path,agent_nickname,updated_at_ms,thread_source,project_id,archived);
        CREATE TABLE thread_spawn_edges(parent_thread_id,child_thread_id);
        CREATE TABLE projects(id,name);
        INSERT INTO projects VALUES (1,'Test Canary');
        INSERT INTO thread_spawn_edges VALUES ('private-id','child-id');
        """)
        a.executemany(
            "INSERT INTO threads VALUES(?,?,?,?,?,?,?,0)",
            [
                (
                    "private-id",
                    "/private-root/alpha",
                    None,
                    None,
                    self.now * 1000,
                    "user",
                    1,
                ),
                (
                    "child-id",
                    "/private-root/beta",
                    "/root/runner",
                    "Sample Agent",
                    self.now * 1000,
                    "subagent",
                    None,
                ),
                (
                    "stale-id",
                    "/private-root/gamma",
                    None,
                    None,
                    (self.now - 990) * 1000,
                    "user",
                    None,
                ),
            ],
        )
        a.commit()
        a.close()
        b = sqlite3.connect(self.home / "thread_history_1.sqlite")
        b.executescript("""
        CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at);
        CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_type,completed_at_ms);
        """)
        for uid, t in [
            ("private-id", self.now),
            ("child-id", self.now),
            ("stale-id", self.now - 1000),
        ]:
            b.execute(
                "INSERT INTO thread_turns VALUES(?,1,1,'inProgress',?,NULL)", (uid, t)
            )
        b.execute(
            "INSERT INTO thread_items VALUES('child-id',1,1,'fileChange',?)",
            (self.now * 1000,),
        )
        b.commit()
        b.close()

    def test_graph_and_events(self):
        rows, events = codex(self.home, self.now)
        parent = next(
            r for r in rows if r["project"] == "Test Canary" and not r["agent"]
        )
        child = next(r for r in rows if r["agent"])
        self.assertEqual(child["project"], parent["project"])
        self.assertEqual(child["parent"], parent["id"])
        self.assertTrue(any(r["state"] == "quiet" for r in rows))
        self.assertIn([self.now, child["id"], "File edit finished", 2], events)
        self.assertNotIn("private-id", str(rows))

    def test_private_and_finish(self):
        monitor = Monitor(True)
        monitor.adapters = {"Codex": (codex, self.home)}
        before = monitor.snapshot()
        for part in [
            b"private-root",
            b"private-id",
            b"Test Canary",
            b"Sample Agent",
            b"runner",
        ]:
            self.assertNotIn(part, before)
        db = sqlite3.connect(self.home / "thread_history_1.sqlite")
        db.execute(
            "UPDATE thread_turns SET status='completed' WHERE thread_id='child-id'"
        )
        db.commit()
        db.close()
        self.assertIn("Agent finished", str(monitor.scan()["notes"]))
        self.assertNotIn("Agent finished", str(monitor.scan()["notes"]))

    def test_claude(self):
        from activity import claude

        folder = self.home / "sessions"
        folder.mkdir()
        meta = {
            "pid": os.getpid(),
            "cwd": "/src/Canary",
            "sessionId": "test-local-session",
            "status": "busy",
            "name": "private text",
            "updatedAt": self.now * 1000,
        }
        (folder / "running.json").write_text(json.dumps(meta))
        files = self.home / "projects" / "-src-Canary"
        sub = files / "test-local-session" / "subagents"
        sub.mkdir(parents=True)
        (files / "test-local-session.jsonl").write_text("never read this")
        (sub / "agent-1.jsonl").touch()
        rows, _ = claude(self.home, self.now)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[1]["parent"], rows[0]["id"])
        self.assertNotIn("private text", str(rows))

    def test_no_sources(self):
        m = Monitor()
        m.adapters = {"Codex": (codex, self.home / "unset")}
        self.assertEqual(m.scan()["rows"], [])


class ServerTests(unittest.TestCase):
    def test_no_arbitrary_files_or_cross_origin_reads(self):
        server = create_server()
        server.monitor.adapters = {}
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def request(path, headers=None):
            c = http.client.HTTPConnection(*server.server_address, timeout=3)
            c.request("GET", path, headers=headers or {})
            reply = c.getresponse()
            body = reply.read()
            c.close()
            return reply.status, body

        status, html = request("/")
        self.assertEqual(status, 200)
        key = re.search(rb'name="swarm" content="([^"]+)"', html).group(1).decode()
        self.assertNotEqual(key, "demo")
        auth = {"X-Swarm-Key": key}
        self.assertEqual(request("/feed", auth)[0], 200)
        self.assertEqual(request("/feed")[0], 403)
        self.assertEqual(
            request("/feed", dict(auth, Origin="https://other.invalid"))[0], 403
        )
        self.assertEqual(request("/feed", dict(auth, Host="other.invalid"))[0], 403)
        self.assertEqual(request("/../activity.py")[0], 404)
        self.assertEqual(request("/swarm.py")[0], 404)
        self.assertEqual(request("/render.js")[0], 200)


if __name__ == "__main__":
    unittest.main()
