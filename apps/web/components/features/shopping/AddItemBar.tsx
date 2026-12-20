"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icons";
import { parseItem, type ParsedItem } from "@/lib/shopping/parseItem";
import { useT } from "@/lib/i18n/useT";
import { useSpeechRecognition } from "@/lib/speech/useSpeechRecognition";

/** Mic (voice add) and a text input; both go through `parseItem` (F5). */
export function AddItemBar({ onAdd }: { onAdd: (item: ParsedItem) => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const speech = useSpeechRecognition();

  const submit = (raw: string) => {
    if (raw.trim() === "") return;
    onAdd(parseItem(raw));
    setText("");
  };

  return (
    <form
      className="shop-add"
      onSubmit={(e) => {
        e.preventDefault();
        submit(text);
      }}
    >
      {speech.supported && (
        <button
          type="button"
          className="shop-mic"
          aria-label={t("shop.voiceAdd")}
          aria-pressed={speech.listening}
          onClick={() => (speech.listening ? speech.stop() : speech.start(submit))}
        >
          <Icon name="mic" size={34} />
        </button>
      )}
      <input
        className="shop-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("shop.addPlaceholder")}
        aria-label={t("shop.add")}
      />
      <button type="submit" className="shop-add-btn">
        {t("shop.add")}
      </button>
    </form>
  );
}
