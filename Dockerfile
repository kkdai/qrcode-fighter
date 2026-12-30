# Stage 1: Build frontend assets
FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html viewer.html guide.html vite.config.ts tsconfig.json ./
COPY public ./public
COPY src ./src
RUN npm run build

# Stage 2: Minimal production runtime (non-root)
FROM node:22-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY src/gen ./src/gen
COPY src/sim ./src/sim
COPY src/server ./src/server

# Remove test files from runtime image
RUN find src -name "*.test.ts" -delete

USER node
EXPOSE 8080

CMD ["node", "src/server/index.ts"]
