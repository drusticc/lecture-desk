# Lecture Desk

A personal notebook for lecture recordings, transcripts, notes, and slides. Keep sources grouped by course or topic, play recordings in the browser, and generate source-cited answers, study guides, practice quizzes, and flashcards.

## Run it

Install [Node.js 22 or later](https://nodejs.org/), open a terminal in this folder, and run:

```sh
npm start
```

Open [http://127.0.0.1:4321](http://127.0.0.1:4321). No Node packages need to be installed. Run a single server per data folder.

Select **Connect ChatGPT**, then **Continue with ChatGPT**, and allow ChatGPT plan usage. Lecture Desk uses OpenAI's [Sign in with ChatGPT flow for local apps](https://developers.openai.com/siwc/token-sharing-open-source). Eligible requests consume the signed-in account's ChatGPT allowance. The app has no API-key billing fallback. The browser must be running on the same computer as the server for the sign-in redirect to work.

## Add lectures

- **Add files** accepts M4A, MP3, WAV, OGG, FLAC, WebM, TXT, Markdown, SRT, VTT, PDF, DOCX, and PPTX up to 100 MiB per file.
- **Add note** lets you paste a transcript or study notes.
- **Study** uses the selected sources with available text. The model receives relevant excerpts and, for follow-up questions, recent study exchanges. Answers include numbered source references you can open in the notebook.
- **PDF extraction** requires Poppler's `pdftotext` on your PATH. Scanned pages and diagrams need a separate text description or OCR copy.
- **DOCX and PPTX extraction** requires Python 3. The app extracts document and slide text. Original files remain available for viewing.

## Optional local transcription

For English audio, install Python 3.10–3.12 and set up faster-whisper:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install faster-whisper
LECTURE_DESK_PYTHON="$PWD/.venv/bin/python" npm start
```

On Windows, use `.venv\Scripts\python.exe` and set `$env:LECTURE_DESK_PYTHON` to that executable's full path in PowerShell. The first transcription downloads the public Whisper model. Once downloaded, transcription runs on your CPU and doesn't use your ChatGPT allowance. Open a recording and select **Transcribe locally** to add a timestamped transcript as a new source.

## Stored data

The ignored `data/` directory contains your notebooks, original files, study answers, and protected ChatGPT credentials. Back up your files locally, and keep that directory out of Git. Set `LECTURE_DESK_DATA` to use a different local data path and `PORT` to use a different loopback port. Only the code belongs in the GitHub repository.

Run `npm test` to check the local notebook API and sample streamed AI responses.
