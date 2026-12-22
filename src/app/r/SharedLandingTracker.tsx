"use client";

import { useEffect, useRef } from "react";

interface SharedLandingTrackerProps {
  code: string;
  hasNickname: boolean;
  borderlineCount: number;
  testId?: string;
}

export function SharedLandingTracker({
  code,
  hasNickname,
  borderlineCount,
  testId = "mbti",
}: SharedLandingTrackerProps) {
  const sentRef = useRef(false);

  useEffect(() => {
    if (sentRef.current) return;
    if (typeof window !== "undefined" && typeof (window as any).gtag === "function") {
      sentRef.current = true;
      (window as any).gtag("event", "shared_landing_view", {
        test_id: testId,
        from_mbti: testId === "mbti" ? code : undefined,
        from_code: code,
        has_nickname: hasNickname,
        borderline_count: borderlineCount,
      });
    }
  }, [code, hasNickname, borderlineCount, testId]);

  return null;
}
