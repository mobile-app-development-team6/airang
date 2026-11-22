FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24.22.3-bookworm-slim AS production
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY scripts/start-hosted.mjs ./scripts/start-hosted.mjs
COPY certs ./certs
COPY data/places ./data/places
COPY data/transit ./data/transit
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
