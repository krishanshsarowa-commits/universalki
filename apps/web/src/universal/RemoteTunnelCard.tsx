import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  UniversalRemoteTunnelStatus,
  UniversalTunnelMode,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  CheckIcon,
  CopyIcon,
  GlobeIcon,
  Loader2Icon,
  LockIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useAtomCommand } from "../state/use-atom-command";
import { failureMessage } from "./bots/failureMessage";
import { universalTunnelConfigure, universalTunnelLive } from "./state";

const NO_TUNNEL_STATUS = Atom.make(
  AsyncResult.success<UniversalRemoteTunnelStatus | null, never>(null),
);

/** Subscribes to live remote HTTPS tunnel status from the primary server. */
export function useRemoteTunnelStatus(
  environmentId: EnvironmentId | null | undefined,
): UniversalRemoteTunnelStatus | null {
  const atom = environmentId ? universalTunnelLive({ environmentId, input: {} }) : NO_TUNNEL_STATUS;
  const result = useAtomValue(atom as typeof NO_TUNNEL_STATUS);
  return AsyncResult.getOrElse(result, () => null);
}

function statusBadgeLabel(status: UniversalRemoteTunnelStatus): string {
  switch (status.phase) {
    case "off":
      return "Off";
    case "installing":
      return "Installing cloudflared…";
    case "starting":
      return "Connecting…";
    case "running":
      return status.mode === "custom" ? "Custom HTTPS live" : "Tunnel live";
    case "stopping":
      return "Stopping…";
    case "error":
      return "Attention needed";
  }
}

export function RemoteTunnelCard(props: {
  readonly environmentId: EnvironmentId;
  readonly status: UniversalRemoteTunnelStatus | null;
  readonly canMaintain: boolean;
}) {
  const { environmentId, status, canMaintain } = props;
  const configureTunnel = useAtomCommand(universalTunnelConfigure, { reportFailure: false });

  const [selectedTab, setSelectedTab] = useState<UniversalTunnelMode | null>(null);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!status) return null;

  const activeTab: UniversalTunnelMode = selectedTab ?? status.mode;
  const effectiveUrl = urlDraft ?? status.configuredUrl ?? "";
  const isWorking = busy || status.phase === "installing" || status.phase === "starting";

  const applyMode = async (input: {
    readonly mode: UniversalTunnelMode;
    readonly publicUrl?: string | null;
    readonly namedToken?: string | null;
  }) => {
    setBusy(true);
    setProblem(null);
    const result = await configureTunnel({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(failureMessage(result.cause, "Could not update remote tunnel settings."));
      return;
    }
    setSelectedTab(null);
    setUrlDraft(null);
    setTokenDraft("");
  };

  const handleCopyUrl = () => {
    if (!status.publicUrl) return;
    void navigator.clipboard?.writeText(status.publicUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <section
      data-testid="remote-tunnel-card"
      className="space-y-3 rounded-xl border border-border p-4 text-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <GlobeIcon className="size-4 text-primary" aria-hidden="true" />
            <span>Access from anywhere (no Tailscale needed)</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Connect your phone over mobile data or any Wi-Fi using a built-in encrypted HTTPS
            Cloudflare Tunnel. Zero accounts, no Tailscale, and passwords/API keys stay encrypted
            end to end.
          </p>
        </div>
        <span
          data-testid="remote-tunnel-phase"
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
            status.phase === "running"
              ? "border-success/40 bg-success/10 text-success"
              : status.phase === "error"
                ? "border-destructive/40 bg-destructive/10 text-destructive"
                : "border-border bg-background text-muted-foreground"
          }`}
        >
          {isWorking ? (
            <Loader2Icon className="size-3 animate-spin" aria-hidden="true" />
          ) : status.phase === "running" ? (
            <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
          ) : null}
          {statusBadgeLabel(status)}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={activeTab === "off" ? "default" : "outline"}
          disabled={!canMaintain || busy}
          onClick={() => {
            setSelectedTab("off");
            if (status.mode !== "off") {
              void applyMode({ mode: "off" });
            }
          }}
        >
          Off
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeTab === "quick" ? "default" : "outline"}
          disabled={!canMaintain || busy}
          onClick={() => {
            setSelectedTab("quick");
            if (status.mode !== "quick") {
              void applyMode({ mode: "quick" });
            }
          }}
        >
          Quick Tunnel (Instant)
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeTab === "named" ? "default" : "outline"}
          disabled={!canMaintain || busy}
          onClick={() => setSelectedTab("named")}
        >
          Permanent Cloudflare Tunnel
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeTab === "custom" ? "default" : "outline"}
          disabled={!canMaintain || busy}
          onClick={() => setSelectedTab("custom")}
        >
          Custom HTTPS URL
        </Button>
      </div>

      {activeTab === "quick" ? (
        <p className="text-xs text-muted-foreground">
          Uses a free temporary <code>trycloudflare.com</code> HTTPS address managed by a
          SHA-256-verified <code>cloudflared</code> binary. Paired phones learn it automatically
          while on Wi-Fi; after a PC reboot, a fresh URL is generated (use{" "}
          <b>Permanent Cloudflare Tunnel</b> for a URL that never changes).
        </p>
      ) : null}

      {activeTab === "named" ? (
        <div className="space-y-2 rounded-lg border border-border bg-card/40 p-3">
          <p className="text-xs text-muted-foreground">
            Create a free tunnel in Cloudflare Zero Trust pointing at{" "}
            <code>http://127.0.0.1:3773</code>, then paste your public hostname and tunnel token
            below. Your token is stored locally with restricted permissions and never displayed
            back.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              aria-label="Permanent tunnel HTTPS URL"
              placeholder="https://my-pc.example.com"
              value={effectiveUrl}
              onChange={(event) => setUrlDraft(event.target.value)}
              disabled={!canMaintain || busy}
            />
            <Input
              type="password"
              aria-label="Cloudflare Tunnel token"
              placeholder={
                status.hasNamedToken
                  ? "Saved token (leave blank to keep)"
                  : "Paste Cloudflare Tunnel token"
              }
              value={tokenDraft}
              onChange={(event) => setTokenDraft(event.target.value)}
              disabled={!canMaintain || busy}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!canMaintain || busy}
              onClick={() =>
                void applyMode({
                  mode: "named",
                  publicUrl: effectiveUrl,
                  ...(tokenDraft.trim().length > 0 ? { namedToken: tokenDraft.trim() } : {}),
                })
              }
            >
              {status.mode === "named" ? "Update & reconnect" : "Start permanent tunnel"}
            </Button>
          </div>
        </div>
      ) : null}

      {activeTab === "custom" ? (
        <div className="space-y-2 rounded-lg border border-border bg-card/40 p-3">
          <p className="text-xs text-muted-foreground">
            Already reverse-proxying UniversalKi with Caddy, Nginx, or your own tunnel? Enter its
            public <code>https://</code> address so phones receive it automatically.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              aria-label="Custom HTTPS URL"
              placeholder="https://universalki.example.com"
              value={effectiveUrl}
              onChange={(event) => setUrlDraft(event.target.value)}
              disabled={!canMaintain || busy}
              className="flex-1"
            />
            <Button
              type="button"
              size="sm"
              disabled={!canMaintain || busy}
              onClick={() =>
                void applyMode({
                  mode: "custom",
                  publicUrl: effectiveUrl,
                })
              }
            >
              Save custom URL
            </Button>
          </div>
        </div>
      ) : null}

      {status.phase === "running" && status.publicUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/30 bg-success/5 px-3 py-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <LockIcon className="size-3.5 text-success" aria-hidden="true" />
              <span>Live HTTPS address (auto-shared with paired phones)</span>
            </div>
            <code className="block truncate text-xs text-foreground">{status.publicUrl}</code>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={handleCopyUrl}>
            {copied ? (
              <>
                <CheckIcon className="size-3.5" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <CopyIcon className="size-3.5" aria-hidden="true" />
                Copy URL
              </>
            )}
          </Button>
        </div>
      ) : null}

      {status.message && status.phase !== "running" ? (
        <p
          role={status.phase === "error" ? "alert" : "status"}
          className={`text-xs ${status.phase === "error" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {status.message}
        </p>
      ) : null}

      {problem ? (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
