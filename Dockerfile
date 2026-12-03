FROM node:22

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --include=dev

COPY . .
RUN npx vite build

EXPOSE 3000

CMD ["npx", "tsx", "server.production.ts"]
