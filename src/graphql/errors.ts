import { GraphQLError } from 'graphql';
import type { ZodError } from 'zod';

export function toValidationGraphQLError(error: ZodError): GraphQLError {
  return new GraphQLError('Validation failed', {
    extensions: {
      code: 'VALIDATION_ERROR',
      errors: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
        code: issue.code,
      })),
    },
  });
}

export function unauthenticatedError(): GraphQLError {
  return new GraphQLError('Authentication required', {
    extensions: { code: 'UNAUTHENTICATED' },
  });
}

export function forbiddenError(): GraphQLError {
  return new GraphQLError('Access denied', {
    extensions: { code: 'FORBIDDEN' },
  });
}

export function notFoundError(resource: string): GraphQLError {
  return new GraphQLError(`${resource} not found`, {
    extensions: { code: 'NOT_FOUND' },
  });
}

export function conflictError(message: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: { code: 'CONFLICT' },
  });
}
