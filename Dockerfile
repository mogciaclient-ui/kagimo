FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && chown -R node:node /app/.next
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["npm", "start"]
