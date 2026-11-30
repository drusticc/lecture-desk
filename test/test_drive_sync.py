import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import uuid
from unittest.mock import patch

import drive_sync as sync


class DriveSyncTest(unittest.TestCase):
    def test_switch_devices_and_protect_local_edits(self):
        remote = {}

        def drive(command, first, second=None, missing=False):
            if command == "cat":
                return remote.get(first)
            if str(first).startswith(sync.REMOTE):
                Path(second).write_bytes(remote[first])
            else:
                remote[second] = Path(first).read_bytes()

        with tempfile.TemporaryDirectory() as tmp, patch.object(sync, "drive", drive):
            first, second = [Path(tmp) / name for name in ("one", "two")]
            for host in (first, second):
                (host / "files").mkdir(parents=True)
            sid = str(uuid.uuid4())
            path = first / "files" / sid
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440",
                            "-t", "1", "-f", "wav", str(path)], check=True)
            original = path.read_bytes()
            source = dict(id=sid, file=True, name="test.wav", mime="audio/wav", size=len(original))
            books = [dict(id=str(uuid.uuid4()), sources=[source], name="First", entries=[])]
            (first / "notebooks.json").write_text(json.dumps(books))
            sync.sync(first, "push", True)
            sync.sync(second, "pull", False)
            restored = sync.read(second / "notebooks.json", [])
            self.assertEqual(restored[0]["sources"][0]["mime"], "audio/ogg")
            self.assertEqual(path.read_bytes(), original)
            self.assertLess((second / "files" / sid).stat().st_size, len(original))
            restored[0]["name"] = "Updated"
            (second / "notebooks.json").write_text(json.dumps(restored))
            sync.sync(second, "push", True)
            with self.assertRaisesRegex(ValueError, "Pull"):
                sync.sync(first, "push", True)
            sync.sync(first, "pull", False)
            self.assertEqual(path.read_bytes(), original)
            local = sync.read(first / "notebooks.json", [])
            self.assertEqual(local[0]["sources"][0]["mime"], "audio/wav")
            self.assertEqual(local[0]["name"], "Updated")
            sync.sync(first, "push", False)
            sync.sync(second, "pull", False)
            recovered = sync.read(second / "notebooks.json", [])[0]["sources"][0]
            self.assertEqual((second / "files" / recovered["localBlob"]).read_bytes(), original)
            sync.sync(first, "push", True)
            (second / "notebooks.json").write_text(json.dumps(books))
            with self.assertRaisesRegex(ValueError, "unsynced"):
                sync.sync(second, "pull", False)
