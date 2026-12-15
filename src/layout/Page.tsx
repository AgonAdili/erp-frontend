/** A screen's frame: sets the document title. */
import { useEffect, type ReactNode } from "react";

import { t } from "@/i18n/mk";

export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    // CORE: tab title "Наслов — EACore"
    if (title) document.title = `${title} — ${t.appName}`;
  }, [title]);
}

/** FE page wrapper. `board` = a module overview or Home (FE .ea-board: board panel titles, numbered sections).
 * The module colour (data-module) is set once on <main> by the shell. */
export function Page({ title, children, narrow, board, className }: { title?: string; children: ReactNode; narrow?: boolean; board?: boolean; className?: string }) {
  useDocumentTitle(title);
  return <div className={`ea-page${board ? " ea-board" : ""}${narrow ? " is-narrow" : ""}${className ? ` ${className}` : ""}`}>{children}</div>;
}
