# v2 hub + web UI. Build from the repo root:
#   docker buildx build -f deploy/hub.Dockerfile --platform linux/amd64,linux/arm64 --build-arg VERSION=0.1.21 -t ghcr.io/darktang3nt69/tankctl-hub:0.1.21 --push .
FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
# the web tests are type-checked against the contract fixtures
COPY contract /contract
RUN npm run build

FROM python:3.13-slim
ARG VERSION=dev
ENV TANKCTL_VERSION=$VERSION PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 TANKCTL_DATA_DIR=/data TANKCTL_STATIC_DIR=/app/web
WORKDIR /app/hub
COPY hub/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY hub/app ./app
COPY contract /app/contract
COPY --from=web /web/dist /app/web
RUN useradd --uid 10001 --no-create-home hub && mkdir /data && chown hub /data
USER 10001
EXPOSE 8080
CMD ["python", "-m", "app"]
