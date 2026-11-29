interface LiveTimeCornerProps {
  nowMs: number;
  synced: boolean;
}

export function LiveTimeCorner({ nowMs, synced }: LiveTimeCornerProps) {
  const dt = new Date(nowMs);
  const timeText = dt.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const dateText = dt.toLocaleDateString([], {
    day: '2-digit',
    month: 'short',
  });

  return (
    <div
      aria-live="off"
      aria-label={`Live synced time: ${timeText} on ${dateText}`}
      className="mt-1 flex items-center gap-1.5 font-mono text-[11px] leading-none text-[#57534E] tabular-nums whitespace-nowrap"
    >
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
          synced ? 'bg-[#047857]' : 'bg-amber-500'
        }`}
        aria-hidden="true"
      />
      <span className="font-semibold text-[#141413]">{timeText}</span>
      <span className="text-[#8A847C]" aria-hidden="true">
        ·
      </span>
      <span className="text-[#8A847C]">{dateText}</span>
    </div>
  );
}
