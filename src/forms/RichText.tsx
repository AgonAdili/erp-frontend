/** Formatted text for fields printed as HTML (reference construction-book page: Quill with headings, emphasis,
 * colours, lists, alignment, links and images; a picked image can be made smaller / larger and moved up / down).
 * Quill loads only when such a form opens. */
import { useEffect, useRef, useState } from "react";
import type Quill from "quill";

import { Button } from "@/components/ui";
import { tr } from "@/i18n";

const TOOLBAR = [
  [{ header: [1, 2, 3, false] }],
  ["bold", "italic", "underline", "strike"],
  [{ color: [] }, { background: [] }],
  [{ list: "ordered" }, { list: "bullet" }],
  [{ indent: "-1" }, { indent: "+1" }],
  [{ align: [] }],
  ["link", "image"],
  ["clean"],
];

export function RichText({ id, value, onChange, disabled }: {
  id?: string; value: unknown; onChange: (html: string) => void; disabled?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Quill | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const [image, setImage] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const QuillCtor = (await import("quill")).default;
      await import("quill/dist/quill.snow.css");
      if (cancelled || !host.current || editor.current) return;
      const q = new QuillCtor(host.current, { theme: "snow", modules: { toolbar: TOOLBAR }, readOnly: disabled });
      const html = typeof value === "string" ? value : "";
      if (html.trim()) q.clipboard.dangerouslyPasteHTML(html);
      q.on("text-change", () => change.current(q.root.innerHTML === "<p><br></p>" ? "" : q.root.innerHTML));
      q.root.addEventListener("click", (e) => setImage(e.target instanceof HTMLImageElement ? e.target : null));
      if (id) q.root.setAttribute("id", id);
      editor.current = q;
    })();
    return () => { cancelled = true; };
    // the editor keeps its own content after the first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = () => { if (editor.current) change.current(editor.current.root.innerHTML); };
  const resize = (delta: number) => {
    if (!image) return;
    image.style.width = `${Math.max(40, (image.offsetWidth || image.naturalWidth || 200) + delta)}px`;
    image.removeAttribute("width");
    sync();
  };
  const move = (dir: -1 | 1) => {
    const block = image?.closest("p, h1, h2, h3, li");
    const sibling = dir < 0 ? block?.previousElementSibling : block?.nextElementSibling;
    if (!block || !sibling) return;
    if (dir < 0) sibling.before(block); else sibling.after(block);
    sync();
  };

  return (
    <div className="ea-rich">
      <div ref={host} />
      {image ? (
        <div className="row-tight" role="toolbar" aria-label={tr("Слика")}>
          <span className="xs muted">{tr("Слика")}: {image.offsetWidth}px</span>
          <Button size="sm" onClick={() => resize(-20)}>{tr("Помала")}</Button>
          <Button size="sm" onClick={() => resize(20)}>{tr("Поголема")}</Button>
          <Button size="sm" onClick={() => move(-1)}>{tr("Горе")}</Button>
          <Button size="sm" onClick={() => move(1)}>{tr("Долу")}</Button>
        </div>
      ) : null}
    </div>
  );
}
