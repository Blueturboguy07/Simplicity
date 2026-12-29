'use client';

import { useEffect, useRef } from 'react';
import '@/lib/publik/publik-report.js';
import { useChat } from '@/lib/hooks/useChat';

/* The onboarding step "Found a bug? Have an idea?": one time for each install,
   on the first quiet main page after the setup. Desktop only, like the button. */
const FeedbackStep = () => {
  const { loading } = useChat();
  const answering = useRef(loading);
  answering.current = loading;

  useEffect(() => {
    if (!('publikReportBridge' in window)) return;
    return window.PublikReport.step({ ready: () => !answering.current });
  }, []);

  return null;
};

export default FeedbackStep;
