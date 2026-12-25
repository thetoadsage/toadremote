FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod *.go ./
RUN go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /relay . && mkdir -p /discovery/results

FROM scratch
COPY --from=build --chown=1000:1000 /discovery /discovery
COPY --from=build /relay /relay
USER 1000:1000
ENTRYPOINT ["/relay"]
