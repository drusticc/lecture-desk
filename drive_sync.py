"""Exchange a single-writer notebook snapshot using an authorized rclone remote."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import uuid

REMOTE = "lecture:Lecture Desk"
FOLDER = None
HEAD = REMOTE + "/notebooks.json"


def digest(path):
    with path.open("rb") as stream:
        value = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
        return value.hexdigest()


def atomic(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        stream.write(content)
    os.replace(stream.name, path)


def read(path, default):
    return json.loads(path.read_bytes()) if path.exists() else default


def drive(*args, missing=False):
    if FOLDER:
        command, source, *targets = args
        def local(remote):
            prefix = REMOTE + "/"
            if not remote.startswith(prefix):
                raise ValueError("Unknown snapshot path.")
            relative = remote[len(prefix):]
            if relative != "notebooks.json" and not re.fullmatch("files/[a-f0-9]{64}", relative):
                raise ValueError("Invalid snapshot path.")
            return FOLDER / relative
        if command == "cat":
            path = local(source)
            return None if missing and not path.exists() else path.read_bytes()
        target = targets[0]
        if isinstance(source, str) and source.startswith(REMOTE + "/"):
            shutil.copyfile(local(source), target)
        else:
            target = local(target)
            target.parent.mkdir(exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as stream:
                temporary = Path(stream.name)
            try:
                shutil.copyfile(source, temporary)
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
        return b""
    result = subprocess.run(["rclone", *map(str, args)], capture_output=True)
    if missing and result.returncode in (3, 4):
        return None
    if result.returncode:
        raise ValueError("Drive request failed. Check the lecture remote, connection, and storage quota.")
    return result.stdout


def latest():
    value = drive("cat", HEAD, missing=True)
    if value is None:
        return None
    snapshot = json.loads(value)
    if snapshot.get("format") != 1:
        raise ValueError("Unsupported Drive notebook format.")
    return snapshot


def attachments(books):
    for book in books:
        for source in book["sources"]:
            if str(uuid.UUID(source["id"])) != source["id"]:
                raise ValueError("Invalid source ID.")
            if source.get("file"):
                yield source


def blob(key):
    if not re.fullmatch("[a-f0-9]{64}", key):
        raise ValueError("Invalid Drive file digest.")
    return REMOTE + "/files/" + key


def sync(data, action, compress):
    db = data / "notebooks.json"
    statefile = data / ("folder-state.json" if FOLDER else "drive-state.json")
    books = read(db, [])
    state = read(statefile, {})
    local_hash = digest(db) if db.exists() else None
    remote = latest()
    revision = remote["revision"] if remote else None
    items = remote["files"] if remote else {}
    local_files = data / "files"
    with tempfile.TemporaryDirectory(dir=data) as tmp:
        temp = Path(tmp)
        if action == "push":
            if revision != state.get("revision"):
                raise ValueError("Drive has another version. Pull it before pushing.")
            manifest = {}
            for source in attachments(books):
                sid = source["id"]
                path = local_files / source.get("localBlob", sid)
                key = digest(path)
                previous = items.get(sid, {})
                if ((key == previous.get("hash") and (not compress or key != previous.get("original") or
                    not source["mime"].startswith("audio/") or source["mime"] == "audio/ogg"))
                    or (compress and previous.get("hash") != previous.get("original") and key == previous.get("original"))):
                    manifest[sid] = previous
                    continue
                entry = dict(hash=key, original=key, name=source["name"], mime=source["mime"])
                upload = path
                if compress and source["mime"].startswith("audio/") and source["mime"] != "audio/ogg":
                    encoded = temp / "copy.ogg"
                    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(path),
                                    "-map", "0:a:0", "-vn", "-ac", "1", "-c:a", "libopus",
                                    "-b:a", "32k", "-application", "voip", str(encoded)], check=True)
                    if encoded.stat().st_size < path.stat().st_size:
                        upload = encoded
                        entry.update(hash=digest(encoded), name=Path(source["name"]).stem + ".ogg", mime="audio/ogg")
                drive("copyto", upload, blob(entry["hash"]))
                manifest[sid] = entry
            current = latest()
            if (current and current["revision"]) != revision:
                raise ValueError("Drive changed during upload. Pull before retrying.")
            revision = str(uuid.uuid4())
            for source in attachments(books):
                source.pop("localBlob", None)
            snapshot = dict(format=1, revision=revision, notebooks=books, files=manifest)
            staged = temp / "notebooks.json"
            staged.write_text(json.dumps(snapshot))
            drive("copyto", staged, HEAD)
        elif action == "pull":
            if not remote:
                raise ValueError("Drive has no notebook snapshot yet. Push from your first device.")
            if revision == state.get("revision"):
                return "Already on the latest Drive version."
            if books and local_hash != state.get("local_hash"):
                raise ValueError("This device has unsynced changes. Its local notebooks were preserved.")
            existing = {s["id"]: s for s in attachments(books)}
            books = remote["notebooks"]
            for book in books:
                for source in book["sources"]:
                    source.pop("localBlob", None)
            for source in attachments(books):
                sid = source["id"]
                entry = items[sid]
                local = existing.get(sid, {})
                local_id = local.get("localBlob", sid)
                target = local_files / local_id
                location = blob(entry["hash"])
                if target.exists() and digest(target) == entry["original"] and sid in existing:
                    if local_id != sid:
                        source["localBlob"] = local_id
                    for field in ("name", "mime", "size"):
                        source[field] = existing[sid][field]
                    continue
                if not target.exists() or digest(target) != entry["hash"]:
                    if target.exists():
                        local_id = str(uuid.uuid4())
                        target = local_files / local_id
                    staged = temp / sid
                    drive("copyto", location, staged)
                    if digest(staged) != entry["hash"]:
                        raise ValueError("Downloaded file failed verification. Retry the pull.")
                    os.replace(staged, target)
                if local_id != sid:
                    source["localBlob"] = local_id
                source.update(name=entry["name"], mime=entry["mime"], size=target.stat().st_size)
            atomic(db, json.dumps(books).encode())
            local_hash = digest(db)
        else:
            raise ValueError("Unknown sync action.")
    atomic(statefile, json.dumps(dict(revision=revision, local_hash=local_hash)).encode())
    return "Pushed to Google Drive." if action == "push" else "Pulled from Google Drive."


if __name__ == "__main__":
    try:
        if sys.argv[4:] == ["folder"]:
            FOLDER = Path("/exchange")
            if not any(line.split()[4] == "/exchange" for line in Path("/proc/self/mountinfo").read_text().splitlines()):
                raise ValueError("Mount a sync folder at /exchange first.")
        message = sync(Path(sys.argv[1]), sys.argv[2], sys.argv[3] == "true")
        print(message.replace("Google Drive", "sync folder").replace("Drive version", "folder version") if FOLDER else message)
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as error:
        print(str(error).replace("Drive", "Sync folder") if FOLDER else str(error), file=sys.stderr)
        sys.exit(1)
