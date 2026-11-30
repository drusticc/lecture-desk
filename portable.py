"""Portable notebook copies. No host configuration or credentials enter the archive."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import uuid
import zipfile

MAX_TOTAL = 4 * 1024**3
MAX_FILE = 100 * 1024**2
MAX_METADATA = 32 * 1024**2
MIMES = {"application/pdf", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
         "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain",
         "audio/mp4", "audio/mpeg", "audio/wav", "audio/ogg", "audio/flac", "audio/webm"}


def require(condition):
    if not condition:
        raise ValueError("Invalid archive or archive exceeds supported limits.")


def identifier(value):
    require(isinstance(value, str) and str(uuid.UUID(value)) == value)
    return value


def string(value, limit):
    require(isinstance(value, str) and len(value) <= limit)
    return value


def database(data):
    path = data / "notebooks.json"
    return json.loads(path.read_bytes()) if path.exists() else []


def write_archive(data, filename):
    books = database(data)
    manifest = {"format": "lecture-desk/1", "notebooks": books, "sha256": {}}
    total = 0
    with zipfile.ZipFile(filename, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for book in books:
            for source in book["sources"]:
                storage = identifier(source.pop("localBlob", source["id"]))
                if not source.get("file"):
                    continue
                sid = identifier(source["id"])
                path = data / "files" / storage
                size = path.stat().st_size
                total += size
                require(size <= MAX_FILE and total <= MAX_TOTAL and sid not in manifest["sha256"])
                with path.open("rb") as original:
                    manifest["sha256"][sid] = hashlib.file_digest(original, "sha256").hexdigest()
                archive.write(path, "files/" + sid, compress_type=zipfile.ZIP_STORED)
        metadata = json.dumps(manifest, ensure_ascii=False).encode()
        require(len(manifest["sha256"]) < 50000)
        require(len(metadata) <= MAX_METADATA and total + len(metadata) <= MAX_TOTAL)
        archive.writestr("manifest.json", metadata)
    require(Path(filename).stat().st_size <= MAX_TOTAL)


def copy_entry(entry, ids):
    mode = entry["mode"]
    require(mode in ("question", "quiz", "flashcards", "summary"))
    result = {"id": str(uuid.uuid4()), "mode": mode, "question": string(entry["question"], 4000), "references": []}
    if "provider" in entry:
        require(entry["provider"] in ("chatgpt", "claude", "gemini"))
        result["provider"] = entry["provider"]
    for sid, name in entry["references"]:
        result["references"].append([ids.get(identifier(sid), sid), string(name, 1024)])
    for key, limit in (("folder", 100), ("title", 140), ("answer", 1000000)):
        if key in entry:
            result[key] = string(entry[key], limit)
    if "items" in entry:
        require(mode in ("quiz", "flashcards") and isinstance(entry["items"], list) and 0 < len(entry["items"]) <= 80)
        result["items"] = []
        for item in entry["items"]:
            copy = {"front": string(item["front"], 2400)}
            if mode == "flashcards":
                copy["back"] = string(item["back"], 3000)
            elif item.get("kind") == "long":
                copy.update(kind="long", rubric=string(item["rubric"], 3000))
            else:
                choices = item["choices"]
                require(isinstance(choices, list) and 2 <= len(choices) <= 8)
                require(type(item["correct"]) is int and 0 <= item["correct"] < len(choices))
                copy.update(choices=[string(c, 1500) for c in choices], correct=item["correct"])
            result["items"].append(copy)
    else:
        require("answer" in result)
    return result


def read_archive(data, filename):
    copies = []
    expected = {"manifest.json"}
    with tempfile.TemporaryDirectory(dir=data) as temporary, zipfile.ZipFile(filename) as archive:
        members = archive.infolist()
        require(len(members) <= 50000 and sum(m.file_size for m in members) <= MAX_TOTAL)
        require(archive.getinfo("manifest.json").file_size <= MAX_METADATA)
        manifest = json.loads(archive.read("manifest.json"))
        require(manifest["format"] == "lecture-desk/1" and isinstance(manifest["notebooks"], list))
        for book in manifest["notebooks"]:
            ids = {identifier(s["id"]): str(uuid.uuid4()) for s in book["sources"]}
            require(len(ids) == len(book["sources"]))
            new = {"id": str(uuid.uuid4()), "name": string(book["name"], 120),
                   "sources": [], "entries": [copy_entry(e, ids) for e in book["entries"]]}
            for source in book["sources"]:
                sid = source["id"]
                name = string(source["name"], 1024)
                require(source["mime"] in MIMES and type(source["file"]) is bool)
                item = {"id": ids[sid], "name": name, "mime": source["mime"], "file": source["file"],
                        "text": string(source["text"], 350000)}
                if source.get("issue"):
                    item["issue"] = string(source["issue"], 4000)
                if source.get("derivedFrom"):
                    original = identifier(source["derivedFrom"])
                    item["derivedFrom"] = ids.get(original, original)
                if item["file"]:
                    member = "files/" + sid
                    require(member not in expected and archive.getinfo(member).file_size <= MAX_FILE)
                    expected.add(member)
                    path = Path(temporary) / item["id"]
                    with archive.open(member) as src, path.open("xb") as dest:
                        shutil.copyfileobj(src, dest)
                    with path.open("rb") as src:
                        require(hashlib.file_digest(src, "sha256").hexdigest() == manifest["sha256"][sid])
                    item["size"] = path.stat().st_size
                new["sources"].append(item)
            copies.append(new)
        require(len(expected) == len(members) and expected == set(archive.namelist()))
        books = database(data)
        names = {b["name"] for b in books}
        for book in copies:
            base = book["name"]
            suffix = 1
            while book["name"] in names:
                suffix += 1
                book["name"] = base[:105] + " (" + str(suffix) + ")"
            names.add(book["name"])
        staged = Path(temporary) / "notebooks.json"
        staged.write_text(json.dumps(books + copies), encoding="utf8")
        created = []
        try:
            for path in Path(temporary).iterdir():
                if path != staged:
                    dest = data / "files" / path.name
                    os.link(path, dest)
                    created.append(dest)
            os.replace(staged, data / "notebooks.json")
        except Exception:
            for path in created:
                path.unlink(missing_ok=True)
            raise
    return len(copies)


if __name__ == "__main__":
    action, directory, filename = sys.argv[1:]
    try:
        if action == "export":
            write_archive(Path(directory), filename)
        elif action == "import":
            print(read_archive(Path(directory), filename))
    except (ValueError, OSError, KeyError, TypeError, RuntimeError, zipfile.BadZipFile):
        sys.exit("Could not process the backup. Check the archive, size limits and available disk space.")
