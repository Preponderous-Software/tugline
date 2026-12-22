# The daily board. Build from the repository root, so the game's sim is in the image:
#   docker build -f board/Dockerfile -t tugline-board .
# Rebuild whenever src/sim or src/game changes, or the server's scores will not match the players'.
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY board ./board
RUN mkdir /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 PORT=8787 BOARD_DATA=/data
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "board/server.mjs"]
