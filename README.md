# Lecture Desk

Keep a course’s recordings, slides, transcripts, and practice quizzes in one notebook. **Start on your own computer.** Docker stores your work there. AI, sync, and server hosting are optional.

## Start on your computer

1. Install and open [Docker Desktop](https://docs.docker.com/get-started/get-docker/). On Linux, Docker Engine 28+ with Compose also works.
2. In a terminal, run the commands below. The VS Code terminal works too. If you already cloned the repo, run just the last command from the `lecture-desk` folder.

   ```sh
   git clone https://github.com/drusticc/lecture-desk.git
   cd lecture-desk
   docker compose up -d --build
   ```

   If you don’t have Git, choose **Code → Download ZIP** on GitHub, extract it, and run the last command in the folder containing `compose.yaml`.
3. Open [Lecture Desk in your browser](http://127.0.0.1:4321). Choose **Create a notebook**, name it after a course, and select **Add files** or **Add note**.

To transcribe a recording, open it and choose **Transcribe locally**. The first run downloads the speech model. You can close the recording dialog and keep studying while Docker runs.

## Connect your AI

Open **AI connections** and choose one provider.

| If you have… | What to do |
| --- | --- |
| An eligible ChatGPT plan | Choose **Continue with ChatGPT**, sign in, and allow plan usage. Study requests use that account’s allowance. |
| A Claude API key | Select **Claude**, then **Open Claude Console**. Copy a workspace API key and a model ID available to that workspace. Enter both and choose **Verify and save**. Claude API usage is billed separately from a Claude subscription. |
| A Gemini API key | Select **Gemini**, then **Open Google AI Studio**. Enter your project’s API key and a text-generation model ID, omitting the `models/` prefix. Choose **Verify and save**. Usage follows your API project’s tier. |

Back in **Study**, **choose the model and check the sources** you want it to read. Ask a question or generate study materials. Reviewing flashcards and answering multiple-choice questions runs locally. In a long-answer quiz, **Grade with AI** sends your written answer for grading.

AI requests send class content to the provider you select. Check its data settings before using private material, especially on Gemini’s unpaid tier. [OpenAI data controls](https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt) · [Claude API data use](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training) · [Gemini API terms](https://ai.google.dev/gemini-api/terms)

## Back up or switch computers

**For a backup or USB transfer**, open **Sync & backups → Download backup**. Save the ZIP on your computer or USB drive. To restore it, choose the ZIP under **Import a Lecture Desk ZIP**, then click **Import notebooks**. Import adds copies alongside existing notebooks. The ZIP includes your recordings and study materials, so keep it private. Reconnect your accounts on a new installation.

**For regular Google Drive sync**, use one device at a time:

1. On the computer holding your notebooks, open **Sync & backups → Connect Google Drive → Open Google sign-in**. Approve access, return to Lecture Desk, and choose **Push notebooks**.
2. On the second computer, connect the same Google account and choose **Pull notebooks** before editing.
3. Whenever you switch, **push on the device you’re leaving, then pull on the device you’re opening**. Sync is manual. If sync reports conflicting edits, download a ZIP of your local work before attempting recovery.

<details>
<summary>Use a OneDrive, Dropbox, Syncthing, or NAS folder instead</summary>

1. On each computer, create or select a dedicated folder in your existing sync service. On Linux it must be writable by UID 1000.
2. Create a file named `.env` beside `compose.yaml`. Set the path to that folder on **this computer**. A Windows example:

   ```dotenv
   LECTURE_DESK_SYNC_FOLDER="C:/Users/you/OneDrive/Lecture Desk Sync"
   ```

3. Start Lecture Desk with the folder enabled. Use this same command for future updates:

   ```sh
   docker compose -f compose.yaml -f compose.folder.yaml up -d --build
   ```

4. In **Sync & backups**, select **Shared folder**. Push from the first computer, let your sync service finish on both devices, then pull on the second.

</details>

## Optional — host it on a private server

A server lets you open the same notebooks from different computers without pushing and pulling. Use a server you control with Docker, Compose, and SSH access. Each friend should run their own instance. Anyone who can access an instance can read its notebooks and use its AI connections.

1. **On the server**, clone the repo and run the same Docker startup commands as above. Keep the default loopback port bindings.
2. **On your computer**, stop any local Lecture Desk instance using those ports. Open a terminal and run this command, replacing `user@YOUR_SERVER` with your SSH login:

   ```sh
   ssh -N -L 127.0.0.1:4321:127.0.0.1:4321 -L 127.0.0.1:53682:127.0.0.1:53682 user@YOUR_SERVER
   ```

3. Leave that terminal open and visit [Lecture Desk](http://127.0.0.1:4321). The first port opens the app and the second handles Google Drive sign-in. Only SSH needs to be reachable from your computer. Press **Ctrl+C** to close the tunnel. Docker keeps running on the server.

## Stop, update, or troubleshoot

- **Stop:** Run `docker compose down`. Your notebooks stay in the Docker volume. Adding `--volumes` deletes that data.
- **Update a Git clone:** Download a backup, run `git pull --ff-only`, then repeat your startup command in the same project folder.
- **Browser won’t connect?** Make sure Docker is running. In the project folder, run `docker compose ps` to check the app’s status and `docker compose logs --tail=100 lecture-desk` for errors.
