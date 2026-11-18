FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24.22.3-bookworm-slim AS production
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY scripts/start-hosted.mjs ./scripts/start-hosted.mjs
# The database and the generated audio. Without a mounted disk they start empty
# on every start; docs/deployment.md says what the service does about that.
RUN mkdir .data && chown node:node .data
USER node
EXPOSE 4000
CMD ["node", "scripts/start-hosted.mjs"]
