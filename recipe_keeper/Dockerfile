FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts
COPY src ./src
COPY public ./public
ENV HA_INGRESS=1
CMD ["node", "src/server.js"]
