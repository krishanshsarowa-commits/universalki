import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  appAccessFor,
  appLabel,
  type AppAccessLevel,
} from "@t3tools/shared/universal/connectedApps";
import { AsyncResult } from "effect/reactivity";

import { cn } from "../../lib/utils";
import { universalAppsStatus } from "../state";
import { grantableApps } from "./connectedAppsModel";

/** Which connected apps a bot may use, and whether each is Read-only or Read & Write. */
export function BotApps({
  environmentId,
  chosen,
  appAccess,
  onChange,
}: {
  environmentId: EnvironmentId;
  chosen: ReadonlyArray<string>;
  appAccess: Readonly<Record<string, AppAccessLevel>>;
  onChange: (
    apps: ReadonlyArray<string>,
    appAccess: Readonly<Record<string, AppAccessLevel>>,
  ) => void;
}) {
  const result = useAtomValue(universalAppsStatus({ environmentId, input: {} }));
  const status = AsyncResult.getOrElse(result, () => null);
  const available = grantableApps(status?.apps ?? []);
  // An app switched on that has since been disconnected stays listed, so it can be switched off.
  const listed = [
    ...available.map((app) => ({
      slug: app.slug,
      name: app.name,
      source: app.source ?? "composio",
      connected: true,
    })),
    ...chosen
      .filter((slug) => !available.some((app) => app.slug === slug))
      .map((slug) => {
        const match = status?.apps.find((app) => app.slug === slug);
        return {
          slug,
          name: match?.name ?? appLabel(slug),
          source: match?.source ?? (slug.startsWith("mcp_") ? "mcp" : "composio"),
          connected: false,
        };
      }),
  ];

  const toggle = (slug: string, on: boolean) => {
    if (on) {
      const nextApps = chosen.includes(slug) ? chosen : [...chosen, slug];
      // Newly granted apps default to Read-only so the bot cannot mutate until explicitly raised.
      const nextAccess: Record<string, AppAccessLevel> = {
        ...appAccess,
        [slug]: appAccess[slug] ?? "read",
      };
      onChange(nextApps, nextAccess);
      return;
    }
    const nextApps = chosen.filter((app) => app !== slug);
    const nextAccess: Record<string, AppAccessLevel> = {};
    for (const [key, value] of Object.entries(appAccess)) {
      if (key !== slug) nextAccess[key] = value;
    }
    onChange(nextApps, nextAccess);
  };

  const setLevel = (slug: string, level: AppAccessLevel) => {
    onChange(chosen, { ...appAccess, [slug]: level });
  };

  return (
    <fieldset className="space-y-2 rounded-lg border p-3 text-sm">
      <legend className="px-1 font-medium">Connected apps</legend>
      {status === null ? (
        <p className="text-muted-foreground">
          {result._tag === "Failure" ? "Connected apps couldn't be read." : "Loading…"}
        </p>
      ) : listed.length === 0 ? (
        <p className="text-muted-foreground">
          {status.configured || (status.mcpApps?.length ?? 0) > 0
            ? "No apps are connected yet. "
            : "Connected apps aren't set up. "}
          <Link to="/bots/apps" className="underline underline-offset-2">
            Open Connected apps
          </Link>
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">
            Apps start in Read-only mode when switched on: writes and sends are blocked by the
            server. In Read &amp; Write, sending anything still asks you first.
          </p>
          <div className="space-y-1.5">
            {listed.map((app) => {
              const enabled = chosen.includes(app.slug);
              const access = appAccessFor(app.slug, appAccess);
              return (
                <div
                  key={app.slug}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 px-2.5 py-1.5"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(event) => toggle(app.slug, event.target.checked)}
                    />
                    <span className="truncate font-medium">{app.name}</span>
                    {app.source === "mcp" ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                        MCP
                      </span>
                    ) : null}
                    {app.connected ? null : (
                      <span className="text-xs text-muted-foreground">(not connected now)</span>
                    )}
                  </label>
                  {enabled ? (
                    <div
                      role="group"
                      aria-label={`${app.name} access`}
                      className="inline-flex shrink-0 rounded-md border bg-muted/40 p-0.5 text-xs"
                    >
                      <button
                        type="button"
                        aria-pressed={access === "read"}
                        className={cn(
                          "cursor-pointer rounded px-2 py-0.5 transition-colors",
                          access === "read"
                            ? "bg-background font-medium text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => setLevel(app.slug, "read")}
                      >
                        Read-only
                      </button>
                      <button
                        type="button"
                        aria-pressed={access === "write"}
                        className={cn(
                          "cursor-pointer rounded px-2 py-0.5 transition-colors",
                          access === "write"
                            ? "bg-background font-medium text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                        onClick={() => setLevel(app.slug, "write")}
                      >
                        Read &amp; Write
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      )}
    </fieldset>
  );
}
