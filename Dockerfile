FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The git SHA of this build, sent with every feedback item (CI passes --build-arg GIT_SHA=…).
ARG GIT_SHA=dev
ENV APP_VERSION=$GIT_SHA
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
# ENV doesn't cross stages: the server reads APP_VERSION at runtime, so set it here too.
ARG GIT_SHA=dev
ENV NODE_ENV=production PORT=8080 APP_VERSION=$GIT_SHA
COPY --from=build /app /app
EXPOSE 8080
CMD ["npx", "tsx", "server.ts"]
