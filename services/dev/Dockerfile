FROM node:24-trixie

ENV NODE_ENV=development

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*

RUN npm install --global --allow-scripts=opencode-ai opencode-ai@1.19.5 \
  && npm cache clean --force

RUN mkdir -p /workspaces/backend /home/node/.cache /home/node/.npm /home/node/.local/share/opencode \
  && chown -R node:node /workspaces /home/node

USER node

WORKDIR /workspaces/backend

RUN git --version
