import {
  BREAK,
  GraphQLError,
  Kind,
  visit,
  type DocumentNode,
  type FragmentDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
  type ValidationRule,
} from 'graphql';

const INTROSPECTION_FIELD_NAMES: ReadonlySet<string> = new Set(['__schema', '__type']);

interface DepthContext {
  readonly fragments: ReadonlyMap<string, FragmentDefinitionNode>;
  readonly visitingFragments: Set<string>;
  readonly fragmentDepths: Map<string, number>;
}

/**
 * Определяет, запрашивает ли документ интроспекцию схемы.
 *
 * Проверки глубины и сложности не применяются к интроспекции: её стандартный
 * запрос (например, из GraphiQL) заведомо глубже и дороже обычных запросов.
 */
export function isIntrospectionQuery(document: DocumentNode): boolean {
  let found = false;

  visit(document, {
    Field(node): unknown {
      if (INTROSPECTION_FIELD_NAMES.has(node.name.value)) {
        found = true;
        return BREAK;
      }

      return undefined;
    },
  });

  return found;
}

/**
 * Оборачивает правило валидации, пропуская интроспекцию схемы.
 */
export function skipIntrospection(rule: ValidationRule): ValidationRule {
  return (context: ValidationContext) => {
    if (isIntrospectionQuery(context.getDocument())) {
      return {};
    }

    return rule(context);
  };
}

function selectionSetDepth(
  selectionSet: SelectionSetNode | undefined,
  context: DepthContext,
): number {
  if (selectionSet === undefined) {
    return 0;
  }

  let maxDepth = 0;

  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      maxDepth = Math.max(maxDepth, fragmentDepth(selection.name.value, context));
      continue;
    }

    if (selection.kind === Kind.FIELD || selection.kind === Kind.INLINE_FRAGMENT) {
      maxDepth = Math.max(maxDepth, 1 + selectionSetDepth(selection.selectionSet, context));
    }
  }

  return maxDepth;
}

function fragmentDepth(name: string, context: DepthContext): number {
  const knownDepth = context.fragmentDepths.get(name);

  if (knownDepth !== undefined) {
    return knownDepth;
  }

  const fragment = context.fragments.get(name);

  if (fragment === undefined) {
    return 0;
  }

  if (context.visitingFragments.has(name)) {
    return Number.POSITIVE_INFINITY;
  }

  context.visitingFragments.add(name);
  const depth = selectionSetDepth(fragment.selectionSet, context);
  context.visitingFragments.delete(name);
  context.fragmentDepths.set(name, depth);

  return depth;
}

/**
 * Ограничивает глубину GraphQL-запроса, игнорируя запросы интроспекции.
 */
export function createDepthLimitRule(maxDepth: number): ValidationRule {
  return skipIntrospection((context: ValidationContext) => {
    const document = context.getDocument();
    const fragments = new Map<string, FragmentDefinitionNode>();

    for (const definition of document.definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) {
        fragments.set(definition.name.value, definition);
      }
    }

    const depthContext: DepthContext = {
      fragments,
      visitingFragments: new Set(),
      fragmentDepths: new Map(),
    };

    for (const definition of document.definitions) {
      if (definition.kind !== Kind.OPERATION_DEFINITION) {
        continue;
      }

      const operationName = definition.name?.value ?? 'unnamedQuery';
      const depth = selectionSetDepth(definition.selectionSet, depthContext);

      if (depth > maxDepth) {
        context.reportError(
          new GraphQLError(
            `${operationName} query depth (${depth}) exceeds the query depth limit of ${maxDepth}`,
            { extensions: { code: 'QUERY_DEPTH_LIMIT_EXCEEDED' } },
          ),
        );
      }
    }

    return {};
  });
}
