FROM node:24-trixie-slim AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --allow-remote=root --ignore-scripts --no-audit --no-fund

FROM packages AS web
COPY src/ src/
COPY public/ public/
COPY index.html tsconfig.json ./
RUN npm run build

FROM node:24-trixie-slim AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --allow-remote=root --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-trixie-slim
WORKDIR /app
COPY --from=runtime /app/node_modules node_modules/
COPY --from=web /app/dist dist/
COPY server/ server/
COPY package.json ./
RUN mkdir -m 700 /state && chown node:node /state
ENV NODE_ENV=production STATE_DIR=/state
USER node
CMD ["node","server/main.mjs"]
