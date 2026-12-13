FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build
ENV NODE_ENV=production
# Hugging Face Spaces expects 7860; Render/Koyeb pass their own PORT.
ENV PORT=7860
EXPOSE 7860
USER node
CMD ["node", "server.js"]
