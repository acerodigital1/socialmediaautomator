"use client";

import { useEffect } from "react";

/**
 * Keeps document.title in sync with live data (e.g. "(2) Pending · Client"). Next's metadata
 * owns the <title> element and may rewrite it after hydration, so re-apply when <head> changes.
 */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
}
