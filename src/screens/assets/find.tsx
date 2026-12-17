/** "Скенирај средство": point at a sticker (or type its number or the asset code) and the asset's card opens. */
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { ApiError } from "@/api/client";
import { Alert, Modal } from "@/components/ui";
import { tr } from "@/i18n";

import { FA, lookupAsset } from "./common";
import { CameraView, ScanField, signal, useWedgeScanner } from "./scanner";

export function FindAssetDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [miss, setMiss] = useState<string | null>(null);
  const find = async (code: string) => {
    setBusy(true);
    setMiss(null);
    try {
      const row = await lookupAsset(code);
      if (!row) {
        signal("error");
        setMiss(tr("Нема средство со бар-код или шифра „{0}“.", code));
        return;
      }
      signal("ok");
      onClose();
      navigate(`/${FA}/${row.id}`);
    } catch (err) {
      signal("error");
      setMiss(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  useWedgeScanner((c) => void find(c));
  return (
    <Modal title={tr("Скенирај средство")} description={tr("Скенирајте ја етикетата на средството, или внесете го бројот под бар-кодот или шифрата на средството.")}
      onClose={onClose}>
      <div className="stack">
        <ScanField onCode={(c) => void find(c)} busy={busy} />
        {miss ? <Alert tone="danger">{miss}</Alert> : null}
        <CameraView onCode={(c) => void find(c)} />
      </div>
    </Modal>
  );
}
