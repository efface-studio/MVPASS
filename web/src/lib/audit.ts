import { useEffect, useState } from "react";

const initial = { q:"", by:"any", action:"", start:"", end:"" };

export function useHistorySearch() {
  const [term, search] = useState("");
  const [page, setPage] = useState(0);
  const [filters, apply] = useState(initial);
  const q = term.trim();
  useEffect(() => {
    if (q === filters.q) return;
    const timer = window.setTimeout(() => {
      apply(previous => ({...previous, q}));
      setPage(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q, filters.q]);
  function change(patch:Partial<typeof initial>) {
    setPage(0);
    apply({...filters, q, ...patch});
  }
  function clear() {
    search("");
    change(initial);
  }
  return {term, search, filters, change, clear, page, setPage, pending:q!==filters.q};
}

export type HistorySearch = ReturnType<typeof useHistorySearch>;
