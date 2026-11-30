# Lecture Desk

A personal, Docker-hosted study notebook. Keep recordings, transcripts, slides, notes and interactive study materials together. Each person should run their own instance and connect their own AI accounts. The instance has one shared workspace.

## Start locally

Install Docker Desktop or Docker Engine 28+ with Compose. From this repository:

```sh
docker compose up -d --build
```

Open **http://127.0.0.1:4321**. Create a notebook for a course, then use **Add files** or **Add note**. The container includes Node, Poppler, Office text extraction, ffmpeg, rclone and faster-whisper. No local Node or Python installation is needed.

Select a recording and choose **Transcribe locally**. The first transcription downloads the Whisper model. After that, English transcription runs on the host CPU. The status banner stays visible when the source dialog is closed. Files up to 100 MiB each are supported. Scanned pages need a text or OCR copy for AI study.

## Study and AI connections

Check the sources you want to study. Open **AI connections** to configure a provider, then select its model in **Study**. Adding files, writing study materials manually, reviewing cards and scoring multiple-choice quizzes work without a provider.

| Connection | Setup | Usage |
| --- | --- | --- |
| ChatGPT | Continue with ChatGPT and allow plan usage | Eligible requests use your connected ChatGPT allowance |
| Claude | Enter a workspace API key and a Messages-compatible model ID available in Claude Console | Anthropic API billing |
| Gemini | Enter a Gemini Developer API key and a text-generation model ID from Google AI Studio, without the `models/` prefix | Your Google API project's tier and quota |

**Verify and save** checks model access without generating text. Keys stay on the Docker host, where the app stores them in a restricted-permission file. Anyone with access to the Docker volume can read them. Disconnect removes the locally saved key. Revoke it in the provider console to disable it everywhere.

AI questions and generation send excerpts from selected sources. Follow-up questions can also send recent exchanges from the same provider when their referenced sources are still selected. Written-answer grading sends the question, grading rubric and your response only when you choose **Grade with AI**. A provider failure returns an error and leaves the provider selection in your hands.

Each provider has its own data controls. Check the applicable terms before using private class material, particularly with free-tier Gemini. [OpenAI data controls](https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt) · [Anthropic data use](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training) · [Google API terms](https://ai.google.dev/gemini-api/terms)

## Backups and syncing

Open **Sync & backups**. All three options include notebooks, source files, transcripts, study folders, quizzes, flashcards and study guides. Keep downloaded copies private. These files contain readable class material. Credentials and downloaded model caches stay on the host.

| Option | When to use it | How it behaves |
| --- | --- | --- |
| Portable ZIP | Backup, USB transfer, or a one-off move | Download to any folder. Import adds independent notebook copies. Existing notebooks are preserved. |
| Google Drive | Moving between devices using the same Google account | Connect in the browser on each host. Push from the first device. Pull before editing on the next one. |
| Shared folder | NAS, Syncthing, Dropbox or OneDrive desktop folder | Mount a dedicated directory. Use the same Push/Pull workflow with **Shared folder** selected. |

Portable backups support up to 4 GiB per archive, 32 MiB of metadata and 100 MiB per attachment. Import verifies attachments before publishing the notebook copies. Allow disk space for the uploaded ZIP and its expanded contents. Exports retain the files present on the exporting device. Quiz practice attempts last for the current practice session.

For shared-folder sync, put this in a local `.env` file next to `compose.yaml` and use an existing directory writable by the container's `node` user (UID 1000 on Linux):

```dotenv
LECTURE_DESK_SYNC_FOLDER="/absolute/path/to/Lecture Desk Sync"
```

On Windows with Docker Desktop, use a path such as `C:/Users/you/OneDrive/Lecture Desk Sync`. Start or update the app with the same Compose files each time:

```sh
docker compose -f compose.yaml -f compose.folder.yaml up -d --build
```

Use one writer at a time. After pushing, wait for the desktop sync client to finish on both devices before pulling. Keep the Docker data volume separate from the exchange folder. Push and pull track revisions and stop on diverging edits. Download a ZIP before resolving a conflict. Compression optionally makes smaller mono Opus copies for sync. Keep a backup of your originals. Old attachment blobs can remain in the destination after removal from a notebook.

## Private server

Run the same Compose project on your server. It publishes ports only on loopback. On your computer, open a private SSH tunnel:

```sh
ssh -N -L 127.0.0.1:4321:127.0.0.1:4321 -L 127.0.0.1:53682:127.0.0.1:53682 user@YOUR_SERVER
```

Browse to **http://127.0.0.1:4321** while the tunnel is open. Port 53682 handles Google Drive sign-in. The server has no user login or tenant isolation. Keep both ports off public interfaces and use an SSH account you control. Every person with access to the instance can read the notebooks and spend its connected AI allowances. [OpenAI self-hosted sign-in guidance](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)

## Updates and recovery

Download a backup, then run `git pull --ff-only` and repeat your Compose startup command. Check `docker compose ps` for health and `docker compose logs --tail=100 lecture-desk` for errors. `docker compose down` preserves the named volume. The `--volumes` option deletes it. Keep the same project directory or Compose project name when upgrading so Docker reuses the existing volume.

To move to another host, start the new instance, import your ZIP and reconnect your desired AI and sync providers. Verify notebooks, a recording and a saved quiz before retiring the original.
