"use client";

import { useEffect, useRef } from "react";

interface SharedLandingTrackerProps {
  code: string;
  hasNickname: boolean;
  borderlineCount: number;
}

export function SharedLandingTracker({
  code,
  hasNickname,
  borderlineCount,
}: SharedLandingTrackerProps) {
  const sentRef = useRef(false);

  useEffect(() => {
    if (sentRef.current) return;
    if (typeof window !== "undefined" && typeof (window as any).gtag === "function") {
      sentRef.current = true;
      (window as any).gtag("event", "shared_landing_view", {
        from_mbti: code,
        has_nickname: hasNickname,
        borderline_count: borderlineCount,
      });
    }
  }, [code, hasNickname, borderlineCount]);

  return null;
}
