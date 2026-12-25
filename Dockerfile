FROM node:24-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY src ./src
COPY web ./web
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY drizzle ./drizzle
COPY twiggy_genie_v1 ./twiggy_genie_v1
COPY src ./src
COPY --from=web /app/dist ./dist
USER node
EXPOSE 3000
# Applies migrations and loads the dataset on every start; both are safe to repeat.
CMD ["node", "src/server.ts"]
