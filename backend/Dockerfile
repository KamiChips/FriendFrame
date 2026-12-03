# Imagen de la API para Azure Container Apps.
# Etapa 1: compila TypeScript -> dist/
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Etapa 2: solo lo necesario para correr (sin TypeScript ni dependencias de desarrollo)
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY certs ./certs

# No correr como root dentro del contenedor
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
