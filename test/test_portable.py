import json
from pathlib import Path
import tempfile
import unittest
import uuid
import zipfile

from portable import read_archive, write_archive
import drive_sync


class TransferTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data = Path(self.tmp.name)
        self.files = self.data / "files"
        self.files.mkdir()
        self.sid = str(uuid.uuid4())
        source = dict(id=self.sid, file=True, mime="audio/ogg", text="", name="lecture.ogg", size=5)
        quiz = dict(id=str(uuid.uuid4()), mode="quiz", question="Quiz", references=[[self.sid, "lecture.ogg"]],
                   folder="Exam", items=[dict(kind="long", front="Explain", rubric="Evidence")])
        self.book = dict(id=str(uuid.uuid4()), name="Math", sources=[source], entries=[quiz])
        (self.files / self.sid).write_bytes(b"audio")
        self.db = self.data / "notebooks.json"
        self.db.write_text(json.dumps([self.book]))
        (self.data / "providers.json").write_text("private")
        self.archive = self.data / "backup.zip"

    def test_portable_round_trip(self):
        write_archive(self.data, self.archive)
        with zipfile.ZipFile(self.archive) as archive:
            self.assertEqual(set(archive.namelist()), {"manifest.json", "files/" + self.sid})
        self.assertEqual(read_archive(self.data, self.archive), 1)
        old, new = json.loads(self.db.read_bytes())
        self.assertEqual(old, self.book)
        self.assertNotEqual(old["id"], new["id"])
        sid = new["sources"][0]["id"]
        self.assertNotEqual(sid, self.sid)
        self.assertEqual(new["entries"][0]["references"][0][0], sid)
        self.assertEqual(new["entries"][0]["items"], old["entries"][0]["items"])
        self.assertEqual((self.files / sid).read_bytes(), b"audio")

    def test_damaged_file_is_rejected_before_commit(self):
        write_archive(self.data, self.archive)
        with zipfile.ZipFile(self.archive) as archive:
            metadata = archive.read("manifest.json")
        with zipfile.ZipFile(self.archive, "w") as archive:
            archive.writestr("manifest.json", metadata)
            archive.writestr("files/" + self.sid, b"damaged")
        before = self.db.read_bytes()
        with self.assertRaises(ValueError):
            read_archive(self.data, self.archive)
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(list(self.files.iterdir()), [self.files / self.sid])

    def test_shared_folder_with_two_devices(self):
        folder = self.data / "exchange"
        folder.mkdir()
        drive_sync.FOLDER = folder
        self.addCleanup(setattr, drive_sync, "FOLDER", None)
        drive_sync.sync(self.data, "push", False)
        other = self.data / "second"
        (other / "files").mkdir(parents=True)
        drive_sync.sync(other, "pull", False)
        self.assertEqual((other / "files" / self.sid).read_bytes(), b"audio")
        self.assertEqual(json.loads((other / "notebooks.json").read_bytes())[0]["entries"], self.book["entries"])
        self.assertFalse((other / "providers.json").exists())
        edited = [dict(self.book, name="Second device")]
        (other / "notebooks.json").write_text(json.dumps(edited))
        drive_sync.sync(other, "push", False)
        self.db.write_text(json.dumps([dict(self.book, name="Conflicting edit")]))
        with self.assertRaises(ValueError):
            drive_sync.sync(self.data, "pull", False)
