import type { FastifyInstance } from 'fastify';
import type { JwtUser } from '../plugins/jwt.js';

declare module 'mercurius' {
  interface MercuriusContext {
    user: JwtUser | null;
  }
}

export interface GraphQLContext {
  readonly app: FastifyInstance;
  readonly user: JwtUser | null;
}
