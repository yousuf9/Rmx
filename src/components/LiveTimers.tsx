import { useEffect, useState } from 'react';
import { formatDuration, formatShortTime } from '../constants/stations';

export function LiveClock({ className = '' }: { className?: string }) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return <span className={className}>{formatShortTime(new Date(nowMs))}</span>;
}

export function LiveElapsedTimer({
  sinceMs,
  className = '',
}: {
  sinceMs: number;
  className?: string;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const elapsed = Number.isFinite(sinceMs) ? Math.max(0, nowMs - sinceMs) : 0;
  return <span className={className}>{formatDuration(elapsed)}</span>;
}
