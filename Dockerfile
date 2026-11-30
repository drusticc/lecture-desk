FROM node:24-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg rclone libgomp1 poppler-utils python3 python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/whisper \
    && /opt/whisper/bin/pip install --no-cache-dir 'faster-whisper==1.2.1' \
    && install -d -o node -g node -m 0700 /var/lib/lecture-desk

WORKDIR /app
COPY --chown=node:node auth.mjs drive_sync.py extract.py server.mjs study.mjs portable.py providers.mjs ./
COPY --chown=node:node public/ ./public/

ENV LECTURE_DESK_BIND=0.0.0.0 \
    LECTURE_DESK_DATA=/var/lib/lecture-desk \
    LECTURE_DESK_PYTHON=/opt/whisper/bin/python \
    RCLONE_CONFIG=/var/lib/lecture-desk/rclone.conf \
    HF_HOME=/var/lib/lecture-desk/models

USER node
EXPOSE 4321
CMD ["node", "server.mjs"]
