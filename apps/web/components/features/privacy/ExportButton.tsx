"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api/client";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/i18n/useT";

interface ExportStatus {
  status: string;
  downloadUrl?: string;
}

/** Request an export, poll every 3 s until it is ready, then offer the 7-day download link (FR-PRIV-03). */
export function ExportButton({ intervalMs = 3000 }: { intervalMs?: number }) {
  const t = useT();
  const [requestId, setRequestId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!requestId || url) return;
    const id = setInterval(async () => {
      try {
        const s = await api<ExportStatus>(`/v1/me/export/${requestId}`);
        if (!alive.current) return;
        if (s.status === "done" && s.downloadUrl) setUrl(s.downloadUrl);
        else if (s.status === "failed") {
          setFailed(true);
          setRequestId(null);
        }
      } catch {
        // keep polling; a transient error is not the end of the export
      }
    }, intervalMs);
    return () => clearInterval(id);
  }, [requestId, url, intervalMs]);

  async function start() {
    setFailed(false);
    try {
      const r = await api<{ requestId: string }>("/v1/me/export", { method: "POST", body: {} });
      setRequestId(r.requestId);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="del-export">
      <Button variant="secondary" size="lg" disabled={requestId !== null} onClick={start}>
        {t("del.export")}
      </Button>
      {requestId && <p role="status">{url ? t("del.exportReady") : t("del.exportPending")}</p>}
      {url && (
        <a className="ui-btn ui-btn--primary" href={url} download>
          {t("del.exportDownload")}
        </a>
      )}
      {failed && <p role="alert">{t("del.exportFailed")}</p>}
    </div>
  );
}
