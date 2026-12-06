import { BOT_STATUS_META, type BotStatus } from "@t3tools/shared/universal/botStatus";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

const DOT_CLASS: Readonly<Record<BotStatus, string>> = {
  working: "bg-info motion-safe:animate-pulse",
  "needs-you": "bg-warning",
  failed: "bg-destructive",
  idle: "bg-muted-foreground/50",
};

const TEXT_CLASS: Readonly<Record<BotStatus, string>> = {
  working: "text-info",
  "needs-you": "text-warning",
  failed: "text-destructive",
  idle: "text-muted-foreground",
};

/** One status dot used consistently across the sidebar, bot header, and settings. */
export function BotStatusDot({
  status,
  size = "sm",
  decorative = false,
  className,
}: {
  status: BotStatus;
  size?: "xs" | "sm";
  /** True when adjacent visible text already names the status. */
  decorative?: boolean;
  className?: string;
}) {
  const meta = BOT_STATUS_META[status];
  return (
    <span
      {...(decorative
        ? { "aria-hidden": true as const }
        : { role: "img" as const, "aria-label": meta.screenReaderText })}
      className={cn(
        "inline-block shrink-0 rounded-full",
        size === "xs" ? "size-2" : "size-2.5",
        DOT_CLASS[status],
        className,
      )}
    />
  );
}

/** Status dot paired with its plain-English label. */
export function BotStatusBadge({ status, className }: { status: BotStatus; className?: string }) {
  const meta = BOT_STATUS_META[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-xs",
        TEXT_CLASS[status],
        className,
      )}
    >
      <BotStatusDot status={status} size="xs" decorative />
      <span>{meta.label}</span>
    </span>
  );
}

/** Places the unified status dot neatly at the lower-right corner of a bot's picture. */
export function BotAvatarStatusFrame({
  status,
  children,
}: {
  status: BotStatus;
  children: ReactNode;
}) {
  return (
    <span className="relative inline-flex shrink-0">
      {children}
      <BotStatusDot
        status={status}
        size="sm"
        className="absolute right-0 bottom-0 ring-2 ring-background"
      />
    </span>
  );
}
