FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY commerce.js genie.js server.js ./
COPY public public
COPY twiggy_genie_v1/*.json twiggy_genie_v1/
ENV DB_PATH=/data/twiggy.sqlite PORT=4317
USER node
EXPOSE 4317
CMD ["node","server.js"]
