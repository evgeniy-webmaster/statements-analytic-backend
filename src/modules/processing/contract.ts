export const STATEMENTS_EXTRACT_STREAM = 'STATEMENTS_EXTRACT';
export const STATEMENTS_EXTRACT_TASKS_SUBJECT = 'statements_extract.tasks';
export const STATEMENTS_EXTRACT_RESULTS_SUBJECT = 'statements_extract.results';
export const STATEMENTS_EXTRACT_RESULTS_DURABLE = 'backend-statements-extract-results';

export const PAIRS_SEARCH_STREAM = 'PAIRS_SEARCH';
export const PAIRS_SEARCH_TASKS_SUBJECT = 'pairs_search.tasks';
export const PAIRS_SEARCH_RESULTS_SUBJECT = 'pairs_search.results';
export const PAIRS_SEARCH_RESULTS_DURABLE = 'backend-pairs-search-results';

export function extractTaskMessageId(sourceId: string, updatedAt: string): string {
  return `task:${sourceId}:${updatedAt}`;
}

export function extractResultMessageId(sourceId: string, updatedAt: string): string {
  return `result:${sourceId}:${updatedAt}`;
}

export function pairSearchTaskMessageId(taskId: string): string {
  return `pairs_task:${taskId}`;
}

export function pairSearchResultMessageId(taskId: string, statementId: string): string {
  return `pairs_result:${taskId}:${statementId}`;
}
