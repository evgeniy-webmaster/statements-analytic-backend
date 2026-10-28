import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import jwt from '@fastify/jwt';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { z } from 'zod';

export const jwtPayloadSchema = z
  .object({
    sub: z.string().min(1),
    roles: z.array(z.string().min(1)).default([]),
    iat: z.number().int().optional(),
    exp: z.number().int().optional(),
    iss: z.string().optional(),
    aud: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .strict();

export type JwtUser = z.infer<typeof jwtPayloadSchema>;

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: JwtUser;
    user: JwtUser;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

const jwtPlugin: FastifyPluginAsync = async (app) => {
  const privateKey = readFileSync(resolve(app.config.jwt.privateKeyPath), 'utf8');
  const publicKey = readFileSync(resolve(app.config.jwt.publicKeyPath), 'utf8');

  await app.register(jwt, {
    secret: { private: privateKey, public: publicKey },
    sign: { algorithm: app.config.jwt.algorithm },
    verify: {
      algorithms: [app.config.jwt.algorithm],
      ...(app.config.jwt.issuer === undefined ? {} : { issuer: app.config.jwt.issuer }),
      ...(app.config.jwt.audience === undefined ? {} : { audience: app.config.jwt.audience }),
    },
  });

  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch {
      await reply.code(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid or missing JWT token',
      });
    }
  });

  app.addHook('onRequest', async (request, reply) => {
    if (request.headers.authorization === undefined) {
      return;
    }

    const payload: unknown = await request.jwtVerify();
    const parsed = jwtPayloadSchema.safeParse(payload);

    if (!parsed.success) {
      return reply.code(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid JWT payload',
      });
    }

    request.user = parsed.data;
  });
};

export default fp(jwtPlugin, { name: 'jwt', dependencies: ['config'] });
