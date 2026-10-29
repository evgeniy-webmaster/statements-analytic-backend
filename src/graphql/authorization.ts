import type { JwtUser } from '../plugins/jwt.js';
import { forbiddenError, unauthenticatedError } from './errors.js';

export interface AccessScope {
  readonly userId: string;
  readonly isAdmin: boolean;
}

export function requireUser(user: JwtUser | null): JwtUser {
  if (user === null) {
    throw unauthenticatedError();
  }

  return user;
}

export function requireSourceAccess(user: JwtUser | null): AccessScope {
  const authenticated = requireUser(user);
  const isAdmin = authenticated.roles.includes('admin');
  const isUser = authenticated.roles.includes('user');

  if (!isAdmin && !isUser) {
    throw forbiddenError();
  }

  return { userId: authenticated.sub, isAdmin };
}
