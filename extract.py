"""Extract text from Office documents or transcribe locally with Whisper."""

from pathlib import Path
import re
import sys
from xml.etree import ElementTree
from zipfile import ZipFile


def office_text(path, kind):
    with ZipFile(path) as archive:
        if kind == ".docx":
            members = ["word/document.xml"]
        else:
            members = sorted(
                (name for name in archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)),
                key=lambda name: int(re.search(r"(\d+)\.xml", name)[1]),
            )
        if sum(archive.getinfo(name).file_size for name in members) > 32_000_000:
            raise ValueError("Document XML is too large.")
        for name in members:
            root = ElementTree.fromstring(archive.read(name))
            if kind == ".pptx":
                print("Slide", re.search(r"(\d+)\.xml", name)[1])
            for paragraph in root.iter():
                if paragraph.tag.endswith("}p"):
                    print("".join(node.text or "" for node in paragraph.iter() if node.tag.endswith("}t")))


def transcribe(path):
    from faster_whisper import WhisperModel

    model = WhisperModel("base.en", device="cpu", compute_type="int8")
    segments, _ = model.transcribe(str(path), vad_filter=True)
    for segment in segments:
        minutes, seconds = divmod(int(segment.start), 60)
        print(f"[{minutes:02}:{seconds:02}] {segment.text.strip()}", flush=True)


if __name__ == "__main__":
    action, filename = sys.argv[1:3]
    path = Path(filename)
    if action == "audio":
        transcribe(path)
    else:
        office_text(path, action)
