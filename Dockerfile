FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && mkdir /data && chown node /data
FROM node:24-alpine
WORKDIR /app
RUN mkdir -p /data /discovery/results && chown node:node /data /discovery/results
COPY --from=build /app/dist dist
COPY --from=build /app/node_modules node_modules
COPY src/server/server.ts src/server/discovery.mjs package.json ./
USER node
CMD ["node","server.ts"]
