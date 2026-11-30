FROM node:24-slim
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.web.config.ts ./
COPY src ./src
RUN npm run web:build

ENV HOST=0.0.0.0 PORT=3000 DB_FILE=/data/app.db
VOLUME /data
EXPOSE 3000
CMD ["npm", "run", "web:start"]
