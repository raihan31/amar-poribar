"use client";

import Link from "next/link";
import { useRef, useState, type DragEvent } from "react";
import type { ReceiptResponse } from "@amar-poribar/shared";
import { Banner } from "@/components/ui/Banner";
import { Icon } from "@/components/ui/icons";
import { api } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/errors";
import { useT } from "@/lib/i18n/useT";
import { compressImage, ImageTooLargeError } from "@/lib/media/compressImage";

export interface ReceiptRead {
  response: ReceiptResponse;
  image: Blob;
}

export interface ReceiptCaptureProps {
  familyId: string;
  onRead: (read: ReceiptRead) => void;
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

type Failure = "tooBig" | "failed" | "noLines" | "plan" | null;

/** D6 step 1: take or drop a memo photo, shrink it on the device, ask the server to read it (FR-TXN-07). */
export function ReceiptCapture({ familyId, onRead }: ReceiptCaptureProps) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>(null);

  async function handle(file: File | undefined) {
    if (!file) return;
    setFailure(null);
    setBusy(true);
    try {
      const { blob } = await compressImage(file);
      const res = await api<ReceiptResponse>(`/v1/families/${familyId}/ai/receipt`, {
        body: { mediaType: "image/jpeg", imageBase64: await toBase64(blob) },
      });
      if (!res.split || res.split.lines.length === 0) setFailure("noLines");
      else onRead({ response: res, image: blob });
    } catch (e) {
      if (e instanceof ImageTooLargeError) setFailure("tooBig");
      else if (e instanceof ApiProblem && (e.code === "plan_required" || e.status === 402 || e.status === 403))
        setFailure("plan");
      else setFailure("failed");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    void handle(e.dataTransfer.files[0]);
  }

  return (
    <div className="rcpt-capture">
      <h1 className="sms-title">{t("receipt.title")}</h1>
      <div
        role="group"
        aria-label={t("receipt.pick")}
        className="rcpt-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
      >
        <Icon name="camera" size={40} />
        <button type="button" className="sms-paste" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? t("receipt.reading") : t("receipt.pick")}
        </button>
        <p className="sms-sub">{t("receipt.drop")}</p>
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          data-testid="receipt-file"
          onChange={(e) => void handle(e.target.files?.[0])}
        />
      </div>
      {failure === "tooBig" && <Banner tone="warn">{t("receipt.tooBig")}</Banner>}
      {failure === "failed" && <Banner tone="danger">{t("receipt.failed")}</Banner>}
      {failure === "noLines" && <Banner tone="warn">{t("receipt.noLines")}</Banner>}
      {failure === "plan" && (
        <Banner tone="warn">
          {t("receipt.plan")} <Link href="/plans">{t("entry.seePlans")}</Link>
        </Banner>
      )}
    </div>
  );
}
