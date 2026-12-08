import { describe, expect, it } from 'vitest';
import {
  buildResearchTitle,
  mergeAnalysisStatus,
  prependSearchHistory,
  sortResearchStatements,
} from './logic.js';

const firstDate = new Date('2026-01-01T00:00:00.000Z');
const secondDate = new Date('2026-01-02T00:00:00.000Z');

describe('buildResearchTitle', () => {
  it('numbers research titles starting from one', () => {
    expect(buildResearchTitle(0)).toBe('Исследование 1');
    expect(buildResearchTitle(1)).toBe('Исследование 2');
    expect(buildResearchTitle(41)).toBe('Исследование 42');
  });
});

describe('prependSearchHistory', () => {
  it('moves an existing pair to the front and keeps older entries', () => {
    const history = [
      { query: 'второй', sensitivity: 50, createdAt: secondDate },
      { query: 'первый', sensitivity: 40, createdAt: firstDate },
    ];

    const result = prependSearchHistory(history, {
      query: 'первый',
      sensitivity: 40,
      createdAt: secondDate,
    });

    expect(result).toEqual([
      { query: 'первый', sensitivity: 40, createdAt: secondDate },
      { query: 'второй', sensitivity: 50, createdAt: secondDate },
    ]);
  });

  it('keeps entries with the same query but another sensitivity', () => {
    const history = [{ query: 'запрос', sensitivity: 50, createdAt: firstDate }];

    const result = prependSearchHistory(history, {
      query: 'запрос',
      sensitivity: 60,
      createdAt: secondDate,
    });

    expect(result.map((entry) => entry.sensitivity)).toEqual([60, 50]);
  });

  it('does not limit the number of history entries', () => {
    const history = Array.from({ length: 100 }, (_, index) => ({
      query: `запрос ${String(index)}`,
      sensitivity: 50,
      createdAt: firstDate,
    }));

    const result = prependSearchHistory(history, {
      query: 'новый',
      sensitivity: 50,
      createdAt: secondDate,
    });

    expect(result).toHaveLength(101);
    expect(result[0]?.query).toBe('новый');
  });
});

describe('mergeAnalysisStatus', () => {
  it('merges pairs and completed tasks into one record per statement and type', () => {
    const result = mergeAnalysisStatus(
      [
        { statementId: 'statement-1', type: 'contradiction' },
        { statementId: 'statement-1', type: 'contradiction' },
        { statementId: 'statement-2', type: 'double_standard' },
      ],
      [
        {
          type: 'contradiction',
          statements: [{ statementId: 'statement-1' }],
        },
        {
          type: 'time_shift',
          statements: [{ statementId: 'statement-2' }],
        },
      ],
      new Set(['statement-1', 'statement-2']),
    );

    expect(result).toEqual([
      {
        statementId: 'statement-1',
        type: 'CONTRADICTION',
        hasPairs: true,
        taskDone: true,
      },
      {
        statementId: 'statement-2',
        type: 'DOUBLE_STANDARD',
        hasPairs: true,
        taskDone: false,
      },
      {
        statementId: 'statement-2',
        type: 'TIME_SHIFT',
        hasPairs: false,
        taskDone: true,
      },
    ]);
  });

  it('ignores statements that are no longer part of the research', () => {
    const result = mergeAnalysisStatus(
      [
        { statementId: 'removed', type: 'contradiction' },
        { statementId: 'kept', type: 'double_standard' },
      ],
      [
        {
          type: 'time_shift',
          statements: [{ statementId: 'removed' }],
        },
      ],
      new Set(['kept']),
    );

    expect(result).toEqual([
      {
        statementId: 'kept',
        type: 'DOUBLE_STANDARD',
        hasPairs: true,
        taskDone: false,
      },
    ]);
  });

  it('returns an empty list without pairs and completed tasks', () => {
    expect(mergeAnalysisStatus([], [], new Set(['statement-1']))).toEqual([]);
  });
});

describe('sortResearchStatements', () => {
  it('orders statements by source order, then by statement order, then research statements', () => {
    const result = sortResearchStatements(
      [
        { id: 'research-2', sourceId: null, order: 2 },
        { id: 'source-b-1', sourceId: 'source-b', order: 1 },
        { id: 'source-a-2', sourceId: 'source-a', order: 2 },
        { id: 'source-a-1', sourceId: 'source-a', order: 1 },
        { id: 'research-1', sourceId: null, order: 1 },
      ],
      ['source-a', 'source-b'],
    );

    expect(result.map((statement) => statement.id)).toEqual([
      'source-a-1',
      'source-a-2',
      'source-b-1',
      'research-1',
      'research-2',
    ]);
  });

  it('puts unknown sources after known sources', () => {
    const result = sortResearchStatements(
      [
        { id: 'unknown', sourceId: 'source-x', order: 0 },
        { id: 'known', sourceId: 'source-a', order: 10 },
      ],
      ['source-a'],
    );

    expect(result.map((statement) => statement.id)).toEqual(['known', 'unknown']);
  });
});
