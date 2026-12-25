FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json index.html ./
COPY public public
COPY src/client src/client
RUN npm run build

FROM golang:1.27-alpine AS backend
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY src/server src/server
RUN CGO_ENABLED=0 go test ./src/server && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /remote ./src/server

FROM alpine:3
WORKDIR /app
RUN mkdir -p /data /discovery/results && chown 1000:1000 /data /discovery/results
COPY --from=build /app/dist dist
COPY --from=backend /remote /remote
USER 1000:1000
CMD ["/remote"]
