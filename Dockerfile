FROM node:24-alpine AS build
WORKDIR /app
COPY app/package*.json ./
RUN npm ci
COPY app/ ./
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY app/package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY app/server ./server
COPY app/client/class ./client/class
COPY app/kritzel.js ./
USER node
EXPOSE 8123
CMD ["node", "kritzel.js"]
