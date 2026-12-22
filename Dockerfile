# syntax=docker/dockerfile:1
# Multi-arch (linux/amd64, linux/arm64):
#   docker buildx build --platform linux/amd64,linux/arm64 -t vibe .

# ---- build ----
# Runs on the build machine's own architecture: the output (JavaScript, the web app and pure-JS
# dependencies; Vibe uses no native addons) is the same for every target, so arm64 images don't
# need to run npm and Vite under emulation.
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /src
COPY package.json package-lock.json* ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY shared shared
COPY server server
COPY web web
RUN npm run build && npm prune --omit=dev --workspaces --include-workspace-root

# ---- runtime ----
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
ARG TARGETARCH
# jellyfin-ffmpeg: upstream ffmpeg plus the hardware paths the transcoder uses (tonemap_cuda / tonemap_opencl bt2390,
# Rockchip RKMPP + RGA on arm64, Dolby Vision reshaping) and a bundled Intel iHD + oneVPL runtime, so QSV and
# VA-API work on current Intel (N100, Arc, Core Ultra). Linked into /usr/local/bin as ffmpeg / ffprobe.
# It is Vibe's build of Jellyfin's Debian package without fdk-aac (GPL-incompatible; Vibe encodes AAC with FFmpeg's own
# encoder), from the same release as the standalone downloads: scripts/ffmpeg.json pins the tag and these checksums,
# and scripts/fetch-ffmpeg.mjs fails when the two differ, so bump them together.
# Distro VA drivers stay for AMD (Mesa) and pre-Broadwell Intel (i965); intel-opencl-icd enables OpenCL tone-mapping.
# For NVIDIA use the nvidia container runtime (see docs/INSTALL.md).
# The package is fetched with retries (a single-shot ADD fails the whole build on one network hiccup) and checked
# against its pinned SHA-256 before apt installs it with its Debian dependencies.
ARG FFMPEG_REPO=Bucifer6/jellyfin-ffmpeg
ARG FFMPEG_TAG=v8.1.3-2-nofdk1
ARG FFMPEG_DEB_SHA256_AMD64=9d19fff93e8ae447ac25c017fad523673fe0a5579af5694ff743ac356967cdc8
ARG FFMPEG_DEB_SHA256_ARM64=690170f30226dd3b9323028bfed7dd53ced2ea3766a6cf43a6c94c5a81169f87
# Where the image's ffmpeg and its GPL source come from (the downloads carry this in FFMPEG-SOURCE.txt).
LABEL org.vibe.ffmpeg.source="https://github.com/${FFMPEG_REPO}/releases/tag/${FFMPEG_TAG}"
RUN set -eux; \
    printf 'Acquire::Retries "5";\n' > /etc/apt/apt.conf.d/80-retries; \
    if [ "$TARGETARCH" = "amd64" ]; then \
      sed -i 's/^Components: main$/Components: main contrib non-free non-free-firmware/' /etc/apt/sources.list.d/debian.sources; \
      extra="intel-media-va-driver-non-free i965-va-driver intel-opencl-icd"; \
      sha="$FFMPEG_DEB_SHA256_AMD64"; \
    else \
      extra=""; \
      sha="$FFMPEG_DEB_SHA256_ARM64"; \
    fi; \
    deb="/tmp/jellyfin-ffmpeg8_${FFMPEG_TAG#v}_bookworm_${TARGETARCH}.deb"; \
    node -e "const [u,p]=process.argv.slice(-2);(async()=>{for(let i=1;;i++){try{const r=await fetch(u,{signal:AbortSignal.timeout(300000)});if(!r.ok)throw new Error('HTTP '+r.status);require('fs').writeFileSync(p,Buffer.from(await r.arrayBuffer()));return}catch(e){if(i>=5)throw e;console.error('ffmpeg fetch failed ('+e.message+'), retrying');await new Promise(s=>setTimeout(s,i*3000))}}})().catch(e=>{console.error(e);process.exit(1)})" \
      "https://github.com/$FFMPEG_REPO/releases/download/$FFMPEG_TAG/$(basename "$deb")" "$deb"; \
    echo "$sha  $deb" | sha256sum -c -; \
    apt-get update; \
    apt-get install -y --no-install-recommends "$deb" ca-certificates libchromaprint-tools tzdata mesa-va-drivers $extra; \
    rm -f "$deb"; \
    ln -s /usr/lib/jellyfin-ffmpeg/ffmpeg /usr/local/bin/ffmpeg; \
    ln -s /usr/lib/jellyfin-ffmpeg/ffprobe /usr/local/bin/ffprobe; \
    ffmpeg -hide_banner -version | head -1; \
    if ffmpeg -hide_banner -buildconf | grep -qi libfdk || ffmpeg -hide_banner -codecs | grep -qi libfdk; then echo 'ffmpeg contains fdk-aac' >&2; exit 1; fi; \
    rm -rf /var/lib/apt/lists/*
# NVIDIA runtime: expose NVENC/NVDEC (video), CUDA (compute: -init_hw_device cuda, tonemap_cuda) and nvidia-smi (utility).
ENV NVIDIA_DRIVER_CAPABILITIES=compute,video,utility
WORKDIR /app
COPY --from=build /src/node_modules node_modules
COPY --from=build /src/shared/package.json shared/package.json
COPY --from=build /src/shared/dist shared/dist
COPY --from=build /src/server/package.json server/package.json
COPY --from=build /src/server/dist server/dist
COPY --from=build /src/server/help server/help
COPY --from=build /src/server/fonts server/fonts
COPY --from=build /src/web/dist web/dist
COPY --from=caddy:2@sha256:05d7be1eb161002c57802c6e55758fb833decec4de0ad085a91306d42c7dba41 /usr/bin/caddy /usr/local/bin/caddy
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/vibe-entrypoint
# Defaults under the original MEDIAMAX_* names, so a container started with any name works: a VIBE_* (or KINORA_*)
# variable you pass (e.g. -e VIBE_PORT=9000) overrides these; a MEDIAMAX_* one replaces them as before.
ENV NODE_ENV=production \
    MEDIAMAX_DATA=/config \
    MEDIAMAX_TRANSCODE_DIR=/transcode \
    MEDIAMAX_RECORDINGS=/recordings \
    MEDIAMAX_PORT=8484
VOLUME ["/config", "/transcode", "/recordings"]
EXPOSE 8484
# The start period covers a first start or an upgrade's database changes, before /health answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s CMD node -e "fetch('http://127.0.0.1:'+(process.env.VIBE_PORT||process.env.KINORA_PORT||process.env.MEDIAMAX_PORT||8484)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Optional PUID/PGID: run as that user (see docker/entrypoint.sh). Unset = root, as in earlier images.
ENTRYPOINT ["/usr/local/bin/vibe-entrypoint"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server/dist/index.js"]
