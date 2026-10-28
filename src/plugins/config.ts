import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import { loadConfig, type AppConfig } from '../config/env.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
  }
}

export interface ConfigPluginOptions {
  config?: AppConfig;
}

const configPlugin: FastifyPluginCallback<ConfigPluginOptions> = (app, options) => {
  app.decorate('config', options.config ?? loadConfig());
};

export default fp(configPlugin, { name: 'config' });
