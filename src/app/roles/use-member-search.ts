'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { directoryHref, type DirectoryState } from '@/lib/roles/directory-url';
import { acceptSearchResult, needsSearch, type SearchDraft } from './search-draft';

export function useMemberSearch(state: DirectoryState) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<SearchDraft>({ value: state.q, submitted: [] });
  const [previous, setPrevious] = useState(state);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  if (state !== previous) {
    setPrevious(state);
    setDraft(acceptSearchResult(draft, state.q));
  }

  useEffect(() => {
    function abandonSearch() {
      clearTimeout(timer.current);
      setDraft({ value: new URLSearchParams(window.location.search).get('q')?.trim() ?? '', submitted: [] });
    }
    function onLink(event: MouseEvent) {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]');
      if (link && !link.hasAttribute('download') && (!link.target || link.target === '_self')) abandonSearch();
    }
    window.addEventListener('popstate', abandonSearch);
    document.addEventListener('click', onLink, true);
    document.addEventListener('submit', abandonSearch, true);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener('popstate', abandonSearch);
      document.removeEventListener('click', onLink, true);
      document.removeEventListener('submit', abandonSearch, true);
    };
  }, []);

  function search(value: string) {
    setDraft(current => ({ ...current, value }));
    clearTimeout(timer.current);
    const term = value.trim();
    if (!needsSearch(value, state.q, state.page, pending || draft.submitted.length > 0)) return;
    function navigate() {
      setDraft(current => ({ ...current, submitted: [...current.submitted, term] }));
      startTransition(() => router.replace(directoryHref({ mode: 'person', q: term, page: 1 }), { scroll: false }));
    }
    if (term) timer.current = setTimeout(navigate, 250);
    else navigate();
  }
  return { query: draft.value, search, updating: state.mode === 'person' && (pending || draft.value.trim() !== state.q) };
}
