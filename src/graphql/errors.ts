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
