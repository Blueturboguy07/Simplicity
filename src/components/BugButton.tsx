'use client';

import { useEffect, useRef } from 'react';
import '@/lib/publik/publik-report.js';

/* "Report a Bug" (publikhq.com): the round button. The page it opens and the
   call to /api/report are in lib/publik/publik-report.js and, in the desktop
   app, desktop/electron-report.cjs. Desktop only: a self-hosted web build has
   no bridge and shows no button. */

/* Fixed names of the pages the person opened. Never a title or an address. */
const visited: string[] = [];

const COLORS = {
  light: { bg: '#ffffff', surface: '#e8edf1', text: '#1f2328', muted: '#59636e', line: '#d0d7de' },
  dark: { bg: '#0d1117', surface: '#21262d', text: '#e6edf3', muted: '#9198a1', line: '#30363d' },
};

const BugButton = ({
  page,
  floating,
  className,
}: {
  /* Absent: a passing screen (loading) that is not a page. */
  page?: string;
  /* At the top right of the window, for screens that have no bar of their own. */
  floating?: boolean;
  className?: string;
}) => {
  const place = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!('publikReportBridge' in window)) return;
    if (page && visited[visited.length - 1] !== page) visited.push(page);
    return window.PublikReport.mount({
      target: floating ? undefined : place.current,
      /* Error texts of the system can quote a question or an answer. Only the
         fixed texts given to note() go with a report. */
      errors: false,
      pages: () => visited.slice(-8),
      colors: COLORS,
    });
  }, [page, floating]);

  return <span ref={place} className={className ?? 'flex empty:hidden'} />;
};

export default BugButton;
