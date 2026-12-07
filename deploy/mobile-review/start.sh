#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker compose up -d --build --wait
docker compose exec -T review sh -ec '
  cd /review-media
  if ! test -s "Vibe Playback.mp4"; then
    ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=640x360:rate=24 \
      -f lavfi -i sine=frequency=440:sample_rate=48000 -t 20 -c:v libx264 \
      -pix_fmt yuv420p -c:a aac -af volume=0.1 -movflags +faststart .rendering.mp4
    mv .rendering.mp4 "Vibe Playback.mp4"
  fi'
docker compose exec -T review node --input-type=module < library.mjs
python3 provision.py
