import { useEffect, useRef } from 'react';

/** Lets one page open another with its search already filled in. A module variable is enough: pages live in one window. */
let pending: { page: string; text: string } | null = null;
const EVENT = 'labos:find';

export function openRecord(navigate: (page: string) => void, page: string, text: string): void {
  pending = { page, text };
  navigate(page);
  window.dispatchEvent(new Event(EVENT)); // the page may already be open
}

/** In a page with a search box: fills it when the page was opened for one record. */
export function useFind(page: string, show: (text: string) => void): void {
  const latest = useRef(show);
  latest.current = show;
  useEffect(() => {
    const take = () => {
      if (pending?.page !== page) return;
      const { text } = pending;
      pending = null;
      latest.current(text);
    };
    take();
    window.addEventListener(EVENT, take);
    return () => window.removeEventListener(EVENT, take);
  }, [page]);
}
