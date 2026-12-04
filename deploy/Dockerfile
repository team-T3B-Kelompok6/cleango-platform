FROM node:24.21.0-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json

FROM manifests AS build-dependencies
RUN npm ci --no-audit --no-fund

FROM manifests AS production-dependencies
RUN npm ci --omit=dev --no-audit --no-fund

FROM build-dependencies AS build-api
COPY backend/ backend/
RUN npm run build:backend

FROM build-dependencies AS build-web
COPY frontend/ frontend/
ARG PUBLIC_API_URL
ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_PUBLIC_API_URL=$PUBLIC_API_URL
RUN npm run build:frontend

FROM production-dependencies AS api
ENV NODE_ENV=production
WORKDIR /app/backend
COPY --from=build-api /app/backend/dist ./dist
USER node
EXPOSE 3101
CMD ["node", "dist/server.js"]

FROM production-dependencies AS web
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/frontend
COPY --from=build-web --chown=node:node /app/frontend/.next ./.next
COPY --from=build-web /app/frontend/public ./public
COPY --from=build-web /app/frontend/next.config.ts ./next.config.ts
USER node
EXPOSE 3100
CMD ["npm", "exec", "--", "next", "start", "--hostname", "0.0.0.0", "--port", "3100"]
