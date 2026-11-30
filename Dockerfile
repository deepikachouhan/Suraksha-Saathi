FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

# Install only locked production dependencies and never copy local environment files.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# The backend serves the complete app shell and its public PWA assets.
COPY server.js session-memory.js index.html manifest.json sw.js icon.svg ./

ENV PORT=3000
EXPOSE 3000
USER node

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
