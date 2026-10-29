import { buildSchema, getIntrospectionQuery, parse, validate } from 'graphql';
import { describe, expect, it } from 'vitest';
import { createDepthLimitRule, isIntrospectionQuery, skipIntrospection } from './limits.js';

const schema = buildSchema(`
  type Query {
    node: Node
  }

  type Node {
    node: Node
    value: String
  }
`);

describe('graphql limits', () => {
  it('recognizes the standard introspection query', () => {
    expect(isIntrospectionQuery(parse(getIntrospectionQuery()))).toBe(true);
  });

  it('allows introspection even when it exceeds the depth limit', () => {
    const document = parse(getIntrospectionQuery());

    expect(validate(schema, document, [createDepthLimitRule(1)])).toEqual([]);
  });

  it('rejects queries deeper than the limit', () => {
    const document = parse('query Deep { node { node { node { value } } } }');
    const errors = validate(schema, document, [createDepthLimitRule(2)]);

    expect(errors[0]?.message).toContain('query depth');
    expect(errors[0]?.extensions?.code).toBe('QUERY_DEPTH_LIMIT_EXCEEDED');
  });

  it('does not add a depth level for fragment spreads', () => {
    const document = parse(`
      query WithFragment {
        node {
          ...NodeFields
        }
      }

      fragment NodeFields on Node {
        node {
          value
        }
      }
    `);

    expect(validate(schema, document, [createDepthLimitRule(3)])).toEqual([]);
    expect(validate(schema, document, [createDepthLimitRule(2)])).toHaveLength(1);
  });

  it('skips wrapped rules for introspection queries', () => {
    const rule = skipIntrospection(() => ({
      Field: (): never => {
        throw new Error('Rule must not run for introspection');
      },
    }));

    expect(validate(schema, parse(getIntrospectionQuery()), [rule])).toEqual([]);
  });
});
