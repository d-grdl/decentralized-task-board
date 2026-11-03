FROM node:24-bookworm-slim AS frontend
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY web/sw-template.js ./web/sw-template.js
RUN npm run build

FROM golang:1.27.4-bookworm AS backend
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY web/assets.go ./web/assets.go
COPY --from=frontend /src/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/taskboard ./cmd/taskboard

FROM alpine:3.23
RUN addgroup -S -g 10001 dtb && adduser -S -D -H -u 10001 -G dtb dtb && mkdir /data && chown dtb:dtb /data && chmod 700 /data
COPY --from=backend /out/taskboard /usr/local/bin/taskboard
USER 10001:10001
ENV DTB_DATA=/data
EXPOSE 7630 7631
ENTRYPOINT ["/usr/local/bin/taskboard"]
