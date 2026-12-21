FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY db ./db
COPY shared ./shared
COPY server ./server
COPY public ./public
USER node
CMD ["node", "server/web.mjs"]
