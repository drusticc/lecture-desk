# Lecture Desk

A personal notebook for lecture recordings, transcripts, notes, and slides. Keep sources grouped by course or topic, play recordings in the browser, and generate source-cited answers, study guides, practice quizzes, and flashcards.

## Run with Docker

Install [Docker Desktop](https://docs.docker.com/get-started/get-docker/) or Docker Engine 28 or later with the Compose plugin. From the cloned repository, run:

```sh
docker compose up -d --build
```

Open [http://127.0.0.1:4321](http://127.0.0.1:4321). The container includes Node.js, PDF and Office text extraction, and faster-whisper. The first transcription downloads the Whisper model. The `lecture-data` volume keeps your notebooks, original files, ChatGPT credentials, and model cache across container rebuilds. `docker compose down` stops the app and keeps the volume. Adding `--volumes` deletes that stored data.

### Run on a private server

Use the same Compose command on your own server. Compose publishes port 4321 on the Docker host's loopback address. For private access from another computer, open an SSH tunnel:

```sh
ssh -N -L 127.0.0.1:4321:127.0.0.1:4321 ubuntu@YOUR_SERVER
```

Keep the SSH connection open and browse to [http://127.0.0.1:4321](http://127.0.0.1:4321). Leave port 4321 closed in the cloud firewall. Use a server you control and follow OpenAI's [self-hosted sign-in guidance](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) for ChatGPT plan credentials. To use the app through a different hostname, its host and origin checks would need to support that address.

## Run directly with Node.js

Install [Node.js 22 or later](https://nodejs.org/), open a terminal in this folder, and run:

```sh
npm start
```

Open [http://127.0.0.1:4321](http://127.0.0.1:4321). No Node packages need to be installed. Run a single server per data folder.

Select **Connect ChatGPT**, then **Continue with ChatGPT**, and allow ChatGPT plan usage. Lecture Desk uses OpenAI's [Sign in with ChatGPT flow for local apps](https://developers.openai.com/siwc/token-sharing-open-source). Eligible requests consume the signed-in account's ChatGPT allowance. The app has no API-key billing fallback. The sign-in callback uses the browser’s loopback address on port 4321.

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

For a direct Node.js install, the ignored `data/` directory contains your notebooks, original files, study answers, and protected ChatGPT credentials. Back up your files locally, and keep that directory out of Git. Set `LECTURE_DESK_DATA` to use a different local data path and `PORT` to use a different loopback port. Only the code belongs in the GitHub repository.

Run `npm test` to check the local notebook API and sample streamed AI responses.

## Google Drive sync

On each Docker host, connect the same Google account once. From the repository run:

```sh
docker compose exec lecture-desk rclone config
```

Create a new remote named **lecture**, select **Google Drive**, leave the client ID and secret blank to use rclone's client, and choose the **drive.file** scope (files created by this app). Skip advanced configuration. For a container, choose **No** when asked whether to use a browser automatically. Follow rclone's printed authorization command on a computer with a browser and rclone installed, then paste its result into the waiting terminal. Select your personal Drive and save the remote. [Headless authorization guide](https://rclone.org/remote_setup/).

In Lecture Desk, open **Google Drive sync**. Push from the device holding your notebooks first. Pull on the next device before editing and push again before switching. Use one writer at a time. Diverging local edits require manual recovery. Drive holds one current notebook snapshot and content-addressed attachments in the Lecture Desk folder. Removing a source from the notebook drops it from the next snapshot; older attachment blobs may remain in Drive.

Select **Compress recordings for upload** to create smaller mono Opus copies when beneficial. Local originals are preserved. A new device downloads the compressed version if that is what you pushed. Uncheck compression and push from the original device to upload full-quality audio. The first sync may take time with many recordings. Google and ChatGPT credentials stay on each host. For a direct install, install rclone and ffmpeg separately and configure the same remote.
