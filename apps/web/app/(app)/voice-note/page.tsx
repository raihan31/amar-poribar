"use client";

import "@/styles/chat.css";
import { Suspense } from "react";
import { VoiceNoteScreen } from "@/components/features/chat/VoiceNoteScreen";

/** Screen 4: record and send a voice note (`?cid=`), or a video message with `&kind=video`. */
export default function VoiceNotePage() {
  return (
    <Suspense>
      <VoiceNoteScreen />
    </Suspense>
  );
}
