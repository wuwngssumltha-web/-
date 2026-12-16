import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

export const LiveClock: React.FC<{ compact?: boolean; variant?: 'default' | 'header' }> = ({
  compact = false,
  variant = 'default',
}) => {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const timeStr = new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  const dateStr = new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(now);

  if (variant === 'header') {
    return (
      <span className="font-mono font-extrabold text-amber-300 tracking-wide tabular-nums whitespace-nowrap">
        {timeStr} น.
      </span>
    );
  }

  return (
    <div className="inline-flex items-center gap-1.5 text-xs text-slate-600 tabular-nums whitespace-nowrap">
      <Clock className="h-3.5 w-3.5 text-[#15803D] shrink-0" />
      {!compact && <span className="hidden lg:inline text-slate-500">{dateStr} ·</span>}
      <span className="font-mono font-semibold text-slate-900">{timeStr} น.</span>
    </div>
  );
};
