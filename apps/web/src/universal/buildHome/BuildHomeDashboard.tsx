import { useAtomValue } from "@effect/atom-react";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { ORANGE_GALAXY_THEME } from "@t3tools/shared/themePalettes";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { Link } from "@tanstack/react-router";
import {
  CalendarIcon,
  ChartLineIcon,
  DollarSignIcon,
  EyeOffIcon,
  GaugeIcon,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { usePrimarySettings } from "../../hooks/useSettings";
import { observeResize } from "../../lib/observeResize";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useUsage } from "../../state/usage";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveHour12 } from "../../timestampFormat";
import { useAppliedThemeId } from "../useAppliedThemeId";
import {
  DASHBOARD_DAYS,
  dashboardSections,
  formatMoney,
  formatTokens,
  type ActivitySection,
  type DashboardSection,
  type DayBar,
  type LimitSection,
  type SpendSection,
  type TokensSection,
  type UsageSection,
  ACTIVITY_LEVELS,
  FREE_COLOR,
} from "./buildDashboardModel";
import "./buildHome.css";

const HIDDEN_KEY = "universalki:build-dashboard";
/** Below this width the page keeps one column, and the panel becomes a line under the message box. */
const PANEL_MIN_WIDTH = 1000;
const GAP = 16;
const panelWidth = (layerWidth: number) => Math.min(440, Math.max(360, layerWidth - 660));

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(HIDDEN_KEY) === "hidden";
  } catch {
    return false;
  }
}

function writeHidden(hidden: boolean) {
  try {
    if (hidden) window.localStorage.setItem(HIDDEN_KEY, "hidden");
    else window.localStorage.removeItem(HIDDEN_KEY);
  } catch {
    // Storage can be off; the choice then lasts until the page closes.
  }
}

/**
 * Build home's usage dashboard (Orange Galaxy only): weekly limits, activity and usage, in a panel
 * beside the message box, or a line under it in narrow windows. Sits in T3's composer stack.
 */
export function BuildHomeDashboard({ besideBanner }: { readonly besideBanner: boolean }) {
  if (useAppliedThemeId() !== ORANGE_GALAXY_THEME.id) return null;
  return <BuildHome besideBanner={besideBanner} />;
}

interface Layout {
  readonly overlay: HTMLElement;
  readonly width: number;
  readonly height: number;
  /** The panel's top inside the overlay, under T3's floating project card when it is there. */
  readonly top: number;
}

function BuildHome({ besideBanner }: { readonly besideBanner: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [hidden, setHidden] = useState(readHidden);
  const [ready, setReady] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the panel's size and place in step with T3's composer layer and project card, through a resize observer
  useLayoutEffect(() => {
    const overlay = anchor.current?.closest<HTMLElement>("[data-chat-composer-overlay]");
    if (!overlay) return;
    const measure = () => {
      const box = overlay.getBoundingClientRect();
      const card = document
        .querySelector<HTMLElement>("[data-thread-details-card]")
        ?.getBoundingClientRect();
      const below =
        card && card.height > 0 && card.right > box.right - 480 ? card.bottom - box.top + 12 : GAP;
      // The heading and message box get the room left of the panel. T3 already narrows its lane for
      // the project card, so the room is measured rather than worked out from the layer's width.
      const lane = overlay.querySelector("[data-chat-composer-stack]")?.parentElement;
      if (lane) {
        const panelLeft = box.right - 24 - panelWidth(box.width);
        const room = panelLeft - (lane.getBoundingClientRect().left + 28) - 40;
        overlay.style.setProperty(
          "--uki-stack-max",
          `${Math.round(Math.max(320, Math.min(576, room)))}px`,
        );
      }
      setLayout({
        overlay,
        width: box.width,
        height: box.height,
        top: Math.max(GAP, Math.round(below)),
      });
    };
    measure();
    const card = document.querySelector("[data-thread-details-card]");
    const stop = observeResize(card ? [overlay, card] : [overlay], measure);
    return () => {
      stop();
      overlay.style.removeProperty("--uki-stack-max");
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits one frame so the message box paints before usage is read
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const hide = (next: boolean) => {
    writeHidden(next);
    setHidden(next);
  };
  const wide = layout !== null && layout.width >= PANEL_MIN_WIDTH;

  return (
    <>
      <span ref={anchor} data-uki-build-home hidden />
      {hidden ? (
        besideBanner ? null : (
          <div className="pointer-events-auto absolute inset-x-0 top-full flex justify-center pt-4">
            <button
              type="button"
              className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => hide(false)}
            >
              Show usage
            </button>
          </div>
        )
      ) : ready && layout ? (
        <Dashboard
          layout={layout}
          wide={wide}
          besideBanner={besideBanner}
          onHide={() => hide(true)}
        />
      ) : null}
    </>
  );
}

function Dashboard({
  layout,
  wide,
  besideBanner,
  onHide,
}: {
  readonly layout: Layout;
  readonly wide: boolean;
  readonly besideBanner: boolean;
  readonly onHide: () => void;
}) {
  const [usageWindow] = useState(() => makeWindow(DASHBOARD_DAYS));
  const [now] = useState(() => Date.now());
  const { merged } = useUsage(usageWindow);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const hour12 = usePrimarySettings((settings) => resolveHour12(settings.timestampFormat));

  // Limits refresh as the Usage page's do when it opens; the helper allows one automatic refresh per
  // environment every five minutes, shared with that page.
  const refreshLimits = useEffectEvent(() => {
    for (const [environmentId, presentation] of presentations) {
      if (presentation.connection.phase === "connected" && presentation.serverConfig !== null) {
        void refreshUsageLimits(
          environmentId,
          () => refreshProviders({ environmentId, input: {} }),
          true,
        );
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes provider limits once when Build home opens
  useEffect(() => {
    refreshLimits();
  }, []);

  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const sections = dashboardSections({
    daily: merged.daily,
    pools,
    now,
    timeZone: usageWindow.timeZone,
  });
  if (sections.length === 0) return null;

  if (!wide) {
    if (besideBanner) return null;
    return <UsageLine sections={sections} />;
  }
  const width = panelWidth(layout.width);
  return createPortal(
    <aside
      data-uki-build-panel
      aria-label="Usage dashboard"
      data-uki-part="panel"
      className="pointer-events-auto absolute overflow-y-auto"
      style={{
        top: layout.top,
        right: 24,
        width,
        maxHeight: Math.max(240, layout.height - layout.top - GAP),
      }}
    >
      <DashboardPanelBody sections={sections} hour12={hour12} onHide={onHide} />
    </aside>,
    layout.overlay,
  );
}

/** The panel's contents: its sections and the hide button. */
export function DashboardPanelBody({
  sections,
  hour12,
  onHide,
}: {
  readonly sections: readonly DashboardSection[];
  readonly hour12: boolean | undefined;
  readonly onHide: () => void;
}) {
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label="Hide the usage dashboard"
              data-uki-part="hide"
              onClick={onHide}
            />
          }
        >
          <EyeOffIcon className="size-3.5" aria-hidden />
        </TooltipTrigger>
        <TooltipPopup>Hide</TooltipPopup>
      </Tooltip>
      {sections.map((section, index) => (
        <SectionView
          key={section.kind === "limit" ? section.key : section.kind}
          section={section}
          first={index === 0}
          hour12={hour12}
        />
      ))}
    </>
  );
}

/** Narrow windows: the panel's headline numbers in one line, and a way to the full Usage page. */
function UsageLine({ sections }: { readonly sections: readonly DashboardSection[] }) {
  const parts = sections.flatMap((section) =>
    section.kind === "limit"
      ? [`${section.name} ${section.remainingPercent}% left`]
      : section.kind === "tokens"
        ? [`${formatTokens(section.total)} tokens this week`]
        : section.kind === "spend"
          ? [`${formatMoney(section.costUsd)} this month`]
          : [],
  );
  return (
    <p
      data-uki-build-line
      className="pointer-events-auto absolute inset-x-0 top-full flex flex-wrap items-center justify-center gap-x-2 pt-4 text-center text-sm text-muted-foreground"
    >
      {parts.length > 0 ? <span>{parts.join(" · ")}</span> : null}
      <Link
        to="/usage"
        className="text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        Usage
      </Link>
    </p>
  );
}

function SectionView({
  section,
  first,
  hour12,
}: {
  readonly section: DashboardSection;
  readonly first: boolean;
  readonly hour12: boolean | undefined;
}) {
  switch (section.kind) {
    case "limit":
      return <LimitView section={section} hour12={hour12} first={first} />;
    case "tokens":
      return <TokensView section={section} first={first} />;
    case "spend":
      return <SpendView section={section} first={first} />;
    case "activity":
      return <ActivityView section={section} />;
    case "usage":
      return <UsageView section={section} />;
  }
}

function Header({
  icon: Icon,
  title,
  detail,
  roomForHide,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly detail: string;
  readonly roomForHide: boolean;
}) {
  return (
    <div data-uki-part="head" data-uki-room={roomForHide || undefined}>
      <h2 data-uki-part="title">
        <Icon aria-hidden />
        {title}
      </h2>
      <span>{detail}</span>
    </div>
  );
}

function Big({
  value,
  unit,
  aside,
  warn,
}: {
  readonly value: string;
  readonly unit: string;
  readonly aside?: string | null;
  readonly warn?: boolean;
}) {
  return (
    <div data-uki-part="big" aria-hidden>
      <span>
        <b data-uki-part="value">{value}</b>
        <span data-uki-part="unit">{unit}</span>
      </span>
      {aside ? (
        <span data-uki-part="aside" data-uki-warn={warn || undefined}>
          {aside}
        </span>
      ) : null}
    </div>
  );
}

const time = (ms: number, hour12: boolean | undefined, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, {
    ...options,
    ...(hour12 === undefined ? {} : { hour12 }),
  }).format(ms);

function projectionText(
  section: LimitSection,
  hour12: boolean | undefined,
): { text: string; warn: boolean } | null {
  const projection = section.projection;
  if (!projection) return null;
  if (projection.kind === "left") {
    return { text: `about ${projection.percent}% left at reset`, warn: false };
  }
  const sameDay = new Date(projection.at).toDateString() === new Date().toDateString();
  const day = sameDay ? "today" : time(projection.at, hour12, { weekday: "short" });
  return {
    text: `runs out ${day}, about ${time(projection.at, hour12, { hour: "numeric" })}`,
    warn: true,
  };
}

function LimitView({
  section,
  hour12,
  first,
}: {
  readonly section: LimitSection;
  readonly hour12: boolean | undefined;
  readonly first: boolean;
}) {
  const resets =
    section.resetsAt === null
      ? ""
      : `Resets ${time(section.resetsAt, hour12, { weekday: "short", hour: "numeric", minute: "2-digit" })}`;
  const projection = projectionText(section, hour12);
  const summary = `${section.name} weekly limit: ${section.remainingPercent}% left${
    projection ? `, ${projection.text}` : ""
  }${resets ? `. ${resets}` : ""}.`;
  return (
    <section aria-label={`${section.name} weekly`} data-uki-part="section">
      <Header
        icon={GaugeIcon}
        title={`${section.name} · weekly`}
        detail={resets}
        roomForHide={first}
      />
      <Big
        value={`${section.remainingPercent}%`}
        unit="left"
        aside={projection?.text ?? null}
        warn={projection?.warn ?? false}
      />
      <p className="sr-only">{summary}</p>
      <DayBars
        days={section.days}
        now={section.now}
        color={section.color}
        caption={`${section.name} tokens per day this week`}
      />
    </section>
  );
}

function TokensView({
  section,
  first,
}: {
  readonly section: TokensSection;
  readonly first: boolean;
}) {
  return (
    <section aria-label="Tokens this week" data-uki-part="section">
      <Header
        icon={ChartLineIcon}
        title="Tokens this week"
        detail="last 7 days"
        roomForHide={first}
      />
      <Big value={formatTokens(section.total)} unit="tokens" />
      <p className="sr-only">{`${formatTokens(section.total)} tokens in the last 7 days.`}</p>
      <DayBars
        days={section.days}
        now={null}
        color={FREE_COLOR}
        caption="Tokens per day, last 7 days"
      />
    </section>
  );
}

function SpendView({
  section,
  first,
}: {
  readonly section: SpendSection;
  readonly first: boolean;
}) {
  const note = section.freeModelsOnly
    ? "Everything this month ran on OpenCode's free models, which don't charge. A Claude or Codex sign-in shows its weekly limits here."
    : null;
  return (
    <section aria-label="Spend this month" data-uki-part="section">
      <Header
        icon={DollarSignIcon}
        title="Spend this month"
        detail={section.monthLabel}
        roomForHide={first}
      />
      <Big value={formatMoney(section.costUsd)} unit="spent" />
      <p className="sr-only">
        {`${formatMoney(section.costUsd)} spent in ${section.monthLabel}, where prices are known.`}
      </p>
      {note ? <p data-uki-part="note">{note}</p> : null}
    </section>
  );
}

/** One group of slim bars per day, all one height (the data is daily); days to come dimmed. */
function DayBars({
  days,
  now,
  color,
  caption,
}: {
  readonly days: readonly DayBar[];
  readonly now: number | null;
  readonly color: string;
  readonly caption: string;
}) {
  const W = 400;
  const H = 50;
  const top = 16;
  const perDay = W / days.length;
  const barW = 6;
  const gap = 2;
  const count = Math.max(1, Math.floor((perDay - 8) / (barW + gap)));
  const max = Math.max(1, ...days.map((bar) => bar.tokens)) * 1.15;
  return (
    <>
      <svg
        viewBox={`0 0 ${W} ${H + top}`}
        data-uki-part="chart"
        aria-hidden
        shapeRendering="crispEdges"
      >
        {days.flatMap((bar, i) => {
          const h = bar.tokens > 0 ? Math.max(3, Math.round((bar.tokens / max) * H)) : 2;
          return Array.from({ length: count }, (_, b) => (
            <rect
              key={`${bar.day}:${b}`}
              x={i * perDay + 4 + b * (barW + gap)}
              y={top + H - h}
              width={barW}
              height={h}
              fill={color}
              opacity={bar.future ? 0.3 : bar.tokens > 0 ? 1 : 0.35}
            />
          ));
        })}
        {now === null ? null : (
          <>
            <rect data-uki-part="now" x={now * perDay} y={10} width={1} height={H + 6} />
            <text data-uki-part="now-label" x={now * perDay} y={8} textAnchor="middle">
              NOW
            </text>
          </>
        )}
      </svg>
      <div data-uki-part="axis" aria-hidden>
        {days.map((bar) => (
          <span key={bar.day}>{bar.label}</span>
        ))}
      </div>
      <HiddenTable
        caption={caption}
        head={["Day", "Tokens"]}
        rows={days.map((bar) => [
          `${bar.label} ${bar.day}`,
          bar.future ? "still to come" : formatTokens(bar.tokens),
        ])}
      />
    </>
  );
}

function ActivityView({ section }: { readonly section: ActivitySection }) {
  const cell = 12;
  const gap = 3;
  const left = 34;
  const top = 15;
  const weekTotals = section.weeks.map((week) =>
    week.reduce((sum, day) => sum + (day?.tokens ?? 0), 0),
  );
  return (
    <section aria-label="Activity" data-uki-part="section">
      <Header
        icon={CalendarIcon}
        title="Activity"
        detail={`${formatTokens(section.total)} tokens · 20 weeks`}
        roomForHide={false}
      />
      <p className="sr-only">{`${formatTokens(section.total)} tokens over the last 20 weeks.`}</p>
      <svg
        viewBox={`0 0 ${left + section.weeks.length * (cell + gap)} ${top + 7 * (cell + gap)}`}
        data-uki-part="chart"
        aria-hidden
      >
        {section.months.map((month) => (
          <text key={`${month.week}:${month.label}`} x={left + month.week * (cell + gap)} y={11}>
            {month.label}
          </text>
        ))}
        {(
          [
            [1, "Mon"],
            [3, "Wed"],
            [5, "Fri"],
          ] as const
        ).map(([row, label]) => (
          <text key={label} x={0} y={top + row * (cell + gap) + 10}>
            {label}
          </text>
        ))}
        {section.weeks.flatMap((week, w) =>
          week.map((day, d) =>
            day === null ? null : (
              <rect
                key={day.day}
                data-uki-today={day.today || undefined}
                x={left + w * (cell + gap)}
                y={top + d * (cell + gap)}
                width={cell}
                height={cell}
                rx={2.5}
                fill={ACTIVITY_LEVELS[day.level]}
              />
            ),
          ),
        )}
      </svg>
      <HiddenTable
        caption="Tokens per week, last 20 weeks"
        head={["Week starting", "Tokens"]}
        rows={section.weeks.map((week, i) => [
          week[0]?.day ?? "",
          formatTokens(weekTotals[i] ?? 0),
        ])}
      />
    </section>
  );
}

function shortDate(day: string): string {
  const [, month, date] = day.split("-");
  const names = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return `${names[Number(month) - 1]} ${Number(date)}`;
}

/** Daily tokens over two weeks, stacked by provider, each day a flat step. */
function UsageView({ section }: { readonly section: UsageSection }) {
  const W = 400;
  const H = 70;
  const steps = section.days.length;
  const totals = section.days.map((_, i) =>
    section.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0),
  );
  const max = Math.max(1, ...totals) * 1.12;
  const y = (value: number) => (H - (value / max) * H).toFixed(1);
  const x = (i: number) => ((i / steps) * W).toFixed(1);
  const layers: ReactNode[] = [];
  const base = Array.from({ length: steps }, () => 0);
  section.series.forEach((series, k) => {
    const upper = series.values.map((value, i) => (base[i] ?? 0) + value);
    let d = `M0 ${H}`;
    upper.forEach((value, i) => (d += ` L${x(i)} ${y(value)} L${x(i + 1)} ${y(value)}`));
    for (let i = steps - 1; i >= 0; i--)
      d += ` L${x(i + 1)} ${y(base[i] ?? 0)} L${x(i)} ${y(base[i] ?? 0)}`;
    layers.push(
      <path
        key={`fill:${series.provider}`}
        d={`${d} Z`}
        fill={series.color}
        opacity={k === 0 ? 0.82 : 0.6}
      />,
    );
    layers.push(
      <path
        key={`edge:${series.provider}`}
        d={upper
          .map((value, i) => `${i ? "L" : "M"}${x(i)} ${y(value)} L${x(i + 1)} ${y(value)}`)
          .join(" ")}
        fill="none"
        stroke={series.color}
        strokeWidth={1.5}
      />,
    );
    upper.forEach((value, i) => (base[i] = value));
  });
  const middle = section.days[Math.floor(steps / 2)] ?? "";
  return (
    <section aria-label="Usage" data-uki-part="section">
      <Header
        icon={ChartLineIcon}
        title="Usage"
        detail={`${formatMoney(section.spendThisMonth)} this month`}
        roomForHide={false}
      />
      <p className="sr-only">
        {`Tokens over the last 14 days: ${section.series
          .map((s) => `${s.label} ${formatTokens(s.total)}`)
          .join(", ")}. ${formatMoney(section.spendThisMonth)} spent this month.`}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} data-uki-part="chart" aria-hidden shapeRendering="crispEdges">
        {layers}
      </svg>
      <div data-uki-part="axis" data-uki-ends aria-hidden>
        <span>{shortDate(section.days[0] ?? "")}</span>
        <span>{shortDate(middle)}</span>
        <span>{shortDate(section.days.at(-1) ?? "")}</span>
      </div>
      <div data-uki-part="legend" aria-hidden>
        {section.series.map((series) => (
          <span key={series.provider}>
            <i data-uki-part="swatch" style={{ background: series.color }} />
            {`${series.label} ${formatTokens(series.total)}`}
          </span>
        ))}
      </div>
      <HiddenTable
        caption="Tokens per day by provider, last 14 days"
        head={["Day", ...section.series.map((s) => s.label)]}
        rows={section.days.map((day, i) => [
          day,
          ...section.series.map((s) => formatTokens(s.values[i] ?? 0)),
        ])}
      />
    </section>
  );
}

function HiddenTable({
  caption,
  head,
  rows,
}: {
  readonly caption: string;
  readonly head: readonly string[];
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
}) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {head.map((cell) => (
            <th key={cell} scope="col">
              {cell}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row[0]}>
            {row.map((cell, i) =>
              i === 0 ? (
                <th key="day" scope="row">
                  {cell}
                </th>
              ) : (
                <td key={head[i] ?? i}>{cell}</td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
