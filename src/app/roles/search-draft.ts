export type SearchDraft = { value: string; submitted: string[] };

// Preserve typing that happened after the acknowledged request. A new search
// from a link, Back, or a request decision takes its input from the URL.
export function acceptSearchResult(draft: SearchDraft, query: string): SearchDraft {
  const index = draft.submitted.lastIndexOf(query);
  if (index < 0) return { value: query, submitted: [] };
  return { value: draft.value, submitted: draft.submitted.slice(index + 1) };
}

export function needsSearch(value: string, query: string, page: number, inFlight: boolean): boolean {
  return inFlight || page !== 1 || value.trim() !== query;
}
