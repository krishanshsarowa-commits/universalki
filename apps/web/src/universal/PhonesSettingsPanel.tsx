import { useAtomValue } from "@effect/atom-react";
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthStandardClientScopes,
  type AuthClientSession,
  type EnvironmentId,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { Link } from "@tanstack/react-router";
import { GlobeIcon, WifiIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { toDesktopClientSessionRecord } from "../components/settings/ConnectionsSettings.logic";
import { resolveDesktopPairingUrl } from "../components/settings/pairingUrls";
import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { QRCodeSvg } from "../components/ui/qr-code";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { requestConfirmDialog } from "../confirmDialog";
import { authEnvironment } from "../state/auth";
import {
  desktopNetworkAccessStateAtom,
  refreshDesktopNetworkAccessState,
} from "../state/desktopNetworkAccess";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import {
  describePhone,
  displayAddress,
  formatCodeTimeLeft,
  groupPairingCode,
  isUniversalTunnelEndpoint,
  newlyPairedPhone,
  pairingBaseUrl,
  phonePairingLabel,
  phoneRoutes,
  phoneSessions,
  PHONE_CODE_REFRESH_MS,
  PHONE_CODE_TTL_SECONDS,
} from "./phonesSettings.logic";
import { RemoteTunnelCard, useRemoteTunnelStatus } from "./RemoteTunnelCard";

interface ShownCode {
  readonly id: string;
  readonly credential: string;
  readonly createdAt: number;
}

const showError = (title: string, error: unknown) =>
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : String(error),
    }),
  );

export function PhonesSettingsPanel() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <SettingsPageContainer>
      <SettingsSection title="Phones" variant="plain">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Phones you pair can see your Build threads and bots and answer anything waiting for you.
            Everything still runs on this PC.
          </p>
          {environmentId ? (
            <PhonesPage environmentId={environmentId} />
          ) : (
            <p role="status">Connect to your UniversalKi environment to continue.</p>
          )}
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function PhonesPage({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const desktopBridge = window.desktopBridge;
  const canReadAccess = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const canPair = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const canMaintain = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const networkAccess = useEnvironmentQuery(desktopBridge ? desktopNetworkAccessStateAtom : null);
  const accessChanges = useEnvironmentQuery(
    canReadAccess ? authEnvironment.accessChanges({ environmentId, input: null }) : null,
  );
  const createCode = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const revokeCode = useAtomCommand(authEnvironment.revokePairingLink, { reportFailure: false });
  const revokePhone = useAtomCommand(authEnvironment.revokeClient, { reportFailure: false });

  const [code, setCode] = useState<ShownCode | null>(null);
  const [pairingStartedAt, setPairingStartedAt] = useState<number | null>(null);
  const [preferredQrRoute, setPreferredQrRoute] = useState<"home" | "away">("away");
  const [now, setNow] = useState(() => Date.now());
  const [confirmingNetwork, setConfirmingNetwork] = useState(false);
  const [turningOn, setTurningOn] = useState(false);
  const shownCodeId = useRef<string | null>(null);

  const tunnel = useRemoteTunnelStatus(environmentId);
  const activeTunnelUrl = tunnel?.phase === "running" ? tunnel.publicUrl : null;
  const exposure = networkAccess.data?.serverExposureState ?? null;
  const routes = phoneRoutes(networkAccess.data?.advertisedEndpoints ?? [], activeTunnelUrl);
  const networkOn = exposure?.mode === "network-accessible";
  const canReachPc = networkOn || activeTunnelUrl !== null;
  const baseUrl = pairingBaseUrl(
    routes,
    routes.away !== null && isUniversalTunnelEndpoint(routes.away) ? preferredQrRoute : "home",
  );
  const event = accessChanges.data;
  const phones = phoneSessions(
    event?.type === "snapshot"
      ? event.payload.clientSessions.map((session: AuthClientSession) =>
          toDesktopClientSessionRecord(session),
        )
      : [],
  );

  const dropCode = (id: string | null) => {
    if (id !== null) void revokeCode({ environmentId, input: { id } });
  };

  const showNewCode = async () => {
    const result = await createCode({
      environmentId,
      input: {
        label: phonePairingLabel(new Date()),
        scopes: [...AuthStandardClientScopes],
        ttlSeconds: PHONE_CODE_TTL_SECONDS,
      },
    });
    if (result._tag === "Success") {
      dropCode(shownCodeId.current);
      shownCodeId.current = result.value.id;
      setCode({ id: result.value.id, credential: result.value.credential, createdAt: Date.now() });
    } else if (!isAtomCommandInterrupted(result)) {
      showError("Could not make a pairing code", squashAtomCommandFailure(result));
      setPairingStartedAt(null);
    }
  };

  const startPairing = () => {
    setPairingStartedAt(Date.now());
    void showNewCode();
  };

  const stopPairing = () => {
    dropCode(shownCodeId.current);
    shownCodeId.current = null;
    setCode(null);
    setPairingStartedAt(null);
  };

  // A phone that signs in while pairing is open used the code on screen; the code then goes away.
  const paired = pairingStartedAt === null ? null : newlyPairedPhone(phones, pairingStartedAt);
  const showingCode = code !== null && paired === null;

  const replaceCode = useEffectEvent(() => void showNewCode());
  const releaseCode = useEffectEvent(() => dropCode(shownCodeId.current));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timers: the countdown and the 2-minute code replacement run only while a code is on screen
  useEffect(() => {
    if (!showingCode || code === null) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const refresh = setTimeout(replaceCode, code.createdAt + PHONE_CODE_REFRESH_MS - Date.now());
    return () => {
      clearInterval(tick);
      clearTimeout(refresh);
    };
  }, [showingCode, code]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the code held on the PC (a pairing link) when the page closes
  useEffect(() => () => releaseCode(), []);

  const turnOnNetworkAccess = async () => {
    if (!desktopBridge) return;
    setTurningOn(true);
    try {
      await desktopBridge.setServerExposureMode("network-accessible");
      refreshDesktopNetworkAccessState();
    } catch (error) {
      showError("Could not turn on network access", error);
    }
    setTurningOn(false);
    setConfirmingNetwork(false);
  };

  const removePhone = async (sessionId: AuthClientSession["sessionId"], name: string) => {
    const confirmed = await requestConfirmDialog(
      `Remove ${name}?\nIt's signed out straight away and needs a new code to come back.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    const result = await revokePhone({ environmentId, input: { sessionId } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      showError("Could not remove the phone", squashAtomCommandFailure(result));
      return;
    }
    // A removed phone must not reopen the pairing it finished: its code is used up.
    shownCodeId.current = null;
    setCode(null);
    setPairingStartedAt(null);
  };

  if (!desktopBridge) {
    return (
      <p role="status" className="text-sm">
        Pair phones from the UniversalKi app on your PC: Settings → Phones.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {paired !== null ? (
        <div
          role="status"
          className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-sm"
        >
          <b>Your phone is paired.</b> It can reach this PC now, and it's listed below.
        </div>
      ) : null}

      <RemoteTunnelCard environmentId={environmentId} status={tunnel} canMaintain={canMaintain} />

      {exposure !== null && !networkOn ? (
        <section className="rounded-xl border border-border p-4">
          <h3 className="text-xs font-bold tracking-wider text-primary uppercase">
            {activeTunnelUrl
              ? "Home Wi-Fi direct access is off (optional)"
              : "Home Wi-Fi network access is off"}
          </h3>
          <p className="mt-2 text-sm">
            {activeTunnelUrl
              ? "Your phone can already reach this PC from anywhere through the HTTPS tunnel above. Turn on home Wi-Fi access too if you also want faster local LAN connections at home."
              : "Turn on Access from anywhere above for instant pairing without restarting, or turn on home Wi-Fi network access below to let phones on your local Wi-Fi reach this PC directly."}
          </p>
          <div className="mt-3 flex items-center gap-3">
            <Button
              size="sm"
              disabled={!canMaintain || turningOn}
              onClick={() => setConfirmingNetwork(true)}
            >
              Turn on network access
            </Button>
            <span className="text-xs text-muted-foreground">UniversalKi restarts once.</span>
          </div>
          <AlertDialog
            open={confirmingNetwork}
            onOpenChange={(open) => {
              if (!open && !turningOn) setConfirmingNetwork(false);
            }}
          >
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>Turn on network access?</AlertDialogTitle>
                <AlertDialogDescription>
                  Phones and other devices on your home network can then reach UniversalKi. Only
                  paired ones can sign in. UniversalKi will restart.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose
                  disabled={turningOn}
                  render={<Button variant="outline" disabled={turningOn} />}
                >
                  Cancel
                </AlertDialogClose>
                <Button disabled={turningOn} onClick={() => void turnOnNetworkAccess()}>
                  {turningOn ? "Restarting…" : "Restart and turn on"}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
        </section>
      ) : null}

      {canReachPc && !showingCode ? (
        <section className="flex items-center justify-between gap-4 rounded-xl border border-border p-4">
          <div className="text-sm">
            <b>Pair a phone</b>
            <p className="text-muted-foreground">
              Shows a code to scan with UniversalKi on the phone. Each code lasts 2 minutes and
              works once.
            </p>
          </div>
          <Button
            size="sm"
            disabled={!canPair || baseUrl === null || showingCode}
            onClick={startPairing}
          >
            Pair a phone
          </Button>
        </section>
      ) : null}

      {canReachPc && showingCode && code !== null && baseUrl !== null ? (
        <section className="flex gap-6 rounded-xl border border-primary/40 p-4">
          <div className="min-w-0 flex-1 space-y-3 text-sm">
            <h3 className="text-xs font-bold tracking-wider text-primary uppercase">
              Pair a phone
            </h3>
            {routes.home !== null &&
            routes.away !== null &&
            isUniversalTunnelEndpoint(routes.away) ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">QR address:</span>
                <Button
                  type="button"
                  size="xs"
                  variant={preferredQrRoute === "away" ? "default" : "outline"}
                  onClick={() => setPreferredQrRoute("away")}
                >
                  Anywhere (HTTPS Tunnel)
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={preferredQrRoute === "home" ? "default" : "outline"}
                  onClick={() => setPreferredQrRoute("home")}
                >
                  Home Wi-Fi (LAN)
                </Button>
              </div>
            ) : null}
            <ol className="list-decimal space-y-1 pl-5">
              <li>
                Open <b>UniversalKi</b> on the phone.
              </li>
              <li>
                Tap <b>Pair with your PC</b>, then <b>Tap to scan</b>.
              </li>
              <li>Point it at this code.</li>
            </ol>
            <div className="rounded-lg border border-border px-3 py-2">
              <div className="text-xs text-muted-foreground">Can't scan? Type these instead</div>
              <div className="mt-1 flex items-baseline gap-3">
                <span className="w-20 text-xs text-muted-foreground">PC address</span>
                <code>{displayAddress(baseUrl)}</code>
              </div>
              <div className="flex items-baseline gap-3">
                <span className="w-20 text-xs text-muted-foreground">Code</span>
                <code className="text-lg font-bold tracking-widest" aria-label="Pairing code">
                  {groupPairingCode(code.credential)}
                </code>
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <div className="h-1.5 w-28 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary"
                  style={{
                    width: `${Math.max(0, 100 - ((now - code.createdAt) / PHONE_CODE_REFRESH_MS) * 100)}%`,
                  }}
                />
              </div>
              <span>
                New code in {formatCodeTimeLeft(code.createdAt + PHONE_CODE_REFRESH_MS - now)} ·
                each code works once
              </span>
            </div>
          </div>
          <div className="flex flex-col items-center gap-3">
            <div className="rounded-xl bg-white p-2">
              <QRCodeSvg
                value={resolveDesktopPairingUrl(baseUrl, code.credential)}
                size={196}
                level="M"
                marginSize={2}
                title="Pairing code. Scan it with UniversalKi on your phone"
              />
            </div>
            <Button size="sm" variant="outline" onClick={stopPairing}>
              Done
            </Button>
          </div>
        </section>
      ) : null}

      {canReachPc ? (
        <section className="space-y-1 rounded-xl border border-border p-4 text-sm">
          <div className="text-xs text-muted-foreground">This PC can be reached</div>
          <div className="flex items-center gap-2">
            <WifiIcon className="size-4" aria-hidden />
            <b className="font-medium">At home</b>
            <span className="text-muted-foreground">
              {routes.home ? displayAddress(routes.home.httpBaseUrl) : "home Wi-Fi access is off"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <GlobeIcon className="size-4" aria-hidden />
            <b className="font-medium">Away from home</b>
            <span className="text-muted-foreground">
              {routes.away ? (
                isUniversalTunnelEndpoint(routes.away) ? (
                  `HTTPS Tunnel, ${displayAddress(routes.away.httpBaseUrl)}`
                ) : (
                  `Tailscale, ${displayAddress(routes.away.httpBaseUrl)}`
                )
              ) : (
                <>
                  Turn on <b>Quick Tunnel</b> above (no Tailscale needed), or configure Tailscale in{" "}
                  <Link to="/settings/access" className="underline underline-offset-2">
                    Sharing &amp; access
                  </Link>
                  .
                </>
              )}
            </span>
          </div>
        </section>
      ) : null}

      <section className="rounded-xl border border-border p-4">
        <div className="mb-2 flex items-baseline gap-2">
          <b>Your phones</b>
          <span className="text-xs text-muted-foreground">
            {phones.length === 0 ? "none yet" : `${phones.length}`}
          </span>
        </div>
        {phones.map((phone) => {
          const name = phone.client.label ?? "Phone";
          return (
            <div
              key={phone.sessionId}
              className="flex items-center gap-3 border-t border-border py-2.5"
            >
              <span
                aria-hidden
                className={`size-2 rounded-full ${phone.connected ? "bg-success" : "bg-muted-foreground/50"}`}
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{name}</div>
                <div className="text-xs text-muted-foreground">{describePhone(phone, now)}</div>
              </div>
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={!canPair}
                onClick={() => void removePhone(phone.sessionId, name)}
              >
                Remove
              </Button>
            </div>
          );
        })}
        <p className="border-t border-border pt-2 text-xs text-muted-foreground">
          {phones.length === 0
            ? "Pair a phone to see it here."
            : "Removing a phone signs it out straight away. It needs a new code to come back."}
        </p>
      </section>
    </div>
  );
}
