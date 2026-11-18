export const STATEMENTS_EXTRACT_STREAM = 'STATEMENTS_EXTRACT';
export const STATEMENTS_EXTRACT_TASKS_SUBJECT = 'statements_extract.tasks';
export const STATEMENTS_EXTRACT_RESULTS_SUBJECT = 'statements_extract.results';
export const STATEMENTS_EXTRACT_RESULTS_DURABLE = 'backend-statements-extract-results';

export function extractMessageId(sourceId: string, updatedAt: string): string {
  return `${sourceId}${updatedAt}`;
}
