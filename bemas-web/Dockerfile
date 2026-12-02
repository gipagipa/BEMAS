# ==========================================
# Multi-Stage Build Dockerfile untuk BEMAS Web
# ==========================================

# Stage 1: Build Environment
FROM node:20.19-alpine AS builder

WORKDIR /app

# Salin manifest dependensi terlebih dahulu agar memanfaatkan cache layer Docker
COPY package*.json ./

# Install dependensi secara bersih dan konsisten
RUN npm ci

# Salin seluruh kode sumber proyek
COPY . .

# Argumen URL backend opsional saat build (kosong untuk proxy Nginx Docker)
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

# Tampilkan tombol login cepat akun demo saat build lokal Docker
ARG VITE_ENABLE_DEMO_LOGIN="false"
ENV VITE_ENABLE_DEMO_LOGIN=${VITE_ENABLE_DEMO_LOGIN}

# Bangun aplikasi untuk distribusi produksi
RUN npm run build

# ==========================================
# Stage 2: Production Nginx Server
# ==========================================
FROM nginx:1.27-alpine AS runner

# Salin konfigurasi kustom Nginx (SPA routing + gzip + security headers)
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Salin artefak hasil build dari stage builder ke direktori web root Nginx
COPY --from=builder /app/dist /usr/share/nginx/html

# Expose port HTTP default
EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

# Jalankan Nginx di foreground
CMD ["nginx", "-g", "daemon off;"]
