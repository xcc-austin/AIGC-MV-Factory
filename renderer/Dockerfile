FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg chromium libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
    libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 \
    fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

ENV REMOTION_CHROME_EXECUTABLE=/usr/bin/chromium \
    NODE_ENV=production

WORKDIR /factory/renderer
COPY renderer/package.json /factory/renderer/package.json
RUN npm install

COPY renderer /factory/renderer
CMD ["npm", "run", "worker"]
