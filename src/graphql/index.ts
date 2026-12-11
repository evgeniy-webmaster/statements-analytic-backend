import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { healthResolvers } from '../modules/health/resolvers.js';
import { pairResolvers } from '../modules/pairs/resolvers.js';
import { researchResolvers } from '../modules/researches/resolvers.js';
import { sourceResolvers } from '../modules/sources/resolvers.js';
import { statementResolvers } from '../modules/statements/resolvers.js';
import { taskResolvers } from '../modules/tasks/resolvers.js';

const baseSchema = `
"""
Служебный корневой тип запросов. Поля добавляются модулями через \`extend type Query\`.
"""
type Query {
  """
  Техническое поле-заглушка, необходимое GraphQL для наличия корневого Query.
  """
  _empty: Boolean
}

"""
Служебный корневой тип мутаций. Поля добавляются модулями через \`extend type Mutation\`.
"""
type Mutation {
  """
  Техническое поле-заглушка, необходимое GraphQL для наличия корневого Mutation.
  """
  _empty: Boolean
}
`;

function loadModuleSchemas(): string {
  const modulesDirectory = join(import.meta.dirname, '..', 'modules');

  return readdirSync(modulesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => existsSync(join(modulesDirectory, entry.name, 'schema.graphql')))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => readFileSync(join(modulesDirectory, entry.name, 'schema.graphql'), 'utf8'))
    .join('\n');
}

export const schema = `${baseSchema}\n${loadModuleSchemas()}`;

export const resolvers = {
  Query: {
    _empty: (): boolean => true,
    ...healthResolvers.Query,
    ...pairResolvers.Query,
    ...researchResolvers.Query,
    ...sourceResolvers.Query,
    ...statementResolvers.Query,
    ...taskResolvers.Query,
  },
  Mutation: {
    _empty: (): boolean => true,
    ...pairResolvers.Mutation,
    ...researchResolvers.Mutation,
    ...sourceResolvers.Mutation,
    ...statementResolvers.Mutation,
  },
  Subscription: {
    ...taskResolvers.Subscription,
  },
  Source: {
    ...statementResolvers.Source,
  },
  Statement: statementResolvers.Statement,
  StatementSearchItem: researchResolvers.StatementSearchItem,
};
