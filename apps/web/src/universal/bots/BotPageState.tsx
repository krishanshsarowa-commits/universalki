import { AlertCircleIcon, BotIcon } from "lucide-react";

import { Button } from "../../components/ui/button";

/** Gentle skeleton shown while a bot or the bot list is loading. */
export function BotLoadingSkeleton({ message }: { message: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center"
    >
      <div className="size-20 rounded-full bg-muted motion-safe:animate-pulse" aria-hidden />
      <div className="h-6 w-40 rounded-md bg-muted motion-safe:animate-pulse" aria-hidden />
      <div
        className="h-24 w-full max-w-xl rounded-2xl bg-muted/70 motion-safe:animate-pulse"
        aria-hidden
      />
      <p className="text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

/** Shown when a link points to a bot that doesn't exist or was removed. */
export function BotNotFoundCard({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <BotIcon className="size-6" aria-hidden />
      </div>
      <h1 data-universal-heading className="text-2xl font-semibold tracking-tight">
        This bot couldn't be found
      </h1>
      <p className="max-w-md text-sm text-muted-foreground">
        It may have been deleted or this link may be out of date.
      </p>
      <Button type="button" variant="outline" onClick={onBack}>
        Back to Bots
      </Button>
    </div>
  );
}

/** Retryable error state for bot pages when details couldn't be loaded from the server. */
export function BotLoadErrorCard({
  message = "Some of this bot's details couldn't be loaded.",
  onRetry,
  onBack,
}: {
  message?: string;
  onRetry: () => void;
  onBack?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center"
    >
      <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <AlertCircleIcon className="size-6" aria-hidden />
      </div>
      <p className="text-base font-medium">{message}</p>
      <p className="max-w-md text-sm text-muted-foreground">
        Check that your UniversalKi server is running, then try again.
      </p>
      <div className="flex gap-2">
        <Button type="button" onClick={onRetry}>
          Try again
        </Button>
        {onBack ? (
          <Button type="button" variant="outline" onClick={onBack}>
            Back to Bots
          </Button>
        ) : null}
      </div>
    </div>
  );
}
