/** A person's photo at the top of their form: a round picture (initials until there is one); click or drop an
 * image to upload it, change or remove it. The upload is the same as any file field (POST /files/, kind image). */
import { useEffect, useId, useRef, useState } from "react";
import { Upload, X } from "@/components/icons";

import { api } from "@/api/client";
import type { StoredFileRef } from "@/components/inputs";
import { Button } from "@/components/ui";
import { tr } from "@/i18n";

function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

export function AvatarInput({ value, onChange, name, disabled, label }: {
  value: unknown;
  onChange: (v: StoredFileRef | null) => void;
  /** Whose photo (for the initials and the accessible name). */
  name: string;
  disabled?: boolean;
  label: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const file = value && typeof value === "object" ? (value as StoredFileRef) : null;
  const src = local ?? file?.inline_url ?? file?.url ?? null;
  useEffect(() => () => { if (local) URL.revokeObjectURL(local); }, [local]);

  const upload = async (f: File) => {
    if (!f.type.startsWith("image/")) { setError(tr("Изберете слика.")); return; }
    setError("");
    setBusy(true);
    setLocal(URL.createObjectURL(f));      // the picture shows at once, while it uploads
    try {
      const form = new FormData();
      form.append("file", f);
      form.append("kind", "image");
      onChange(await api.post<StoredFileRef>("/files/", form));
    } catch (e) {
      setLocal(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const pick = () => { if (!disabled && !busy) input.current?.click(); };

  return (
    <div className="ea-avatar-field">
      <button type="button" className={`ea-avatar${over ? " is-over" : ""}${busy ? " is-busy" : ""}`} onClick={pick} disabled={disabled}
        aria-label={src ? tr("Промени фотографија: {0}", name || label) : tr("Додај фотографија: {0}", name || label)}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void upload(f); }}>
        {src ? <img src={src} alt="" /> : <span className="ea-avatar-initials" aria-hidden>{initials(name) || <Upload />}</span>}
        {busy ? <span className="spinner" aria-hidden /> : null}
      </button>
      <div className="stack-sm">
        <span className="form-label">{label}</span>
        {!disabled ? (
          <div className="row-tight">
            <Button size="sm" icon={Upload} busy={busy} onClick={pick}>{src ? tr("Промени") : tr("Прикачи фотографија")}</Button>
            {src ? <Button size="sm" variant="ghost" icon={X} onClick={() => { setLocal(null); onChange(null); }}>{tr("Отстрани")}</Button> : null}
          </div>
        ) : null}
        <span className="ea-meta">{tr("JPG или PNG; кликнете на сликата или повлечете ја тука.")}</span>
        {error ? <span className="ea-field-err" role="alert">{error}</span> : null}
      </div>
      <input ref={input} id={id} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
    </div>
  );
}

/** A person's photo where it is only shown (the page title of their record): round, initials until there is one. */
export function AvatarImage({ value, name, className }: { value: unknown; name: string; className?: string }) {
  const file = value && typeof value === "object" ? (value as StoredFileRef) : null;
  const src = file?.inline_url ?? file?.url ?? null;
  return (
    <span className={`ea-avatar is-static${className ? ` ${className}` : ""}`} aria-hidden>
      {src ? <img src={src} alt="" /> : <span className="ea-avatar-initials">{initials(name)}</span>}
    </span>
  );
}

