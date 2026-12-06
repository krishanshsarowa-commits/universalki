import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ChartNoAxesColumnIcon,
  EllipsisIcon,
  MessageSquarePlusIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { threadEnvironment } from "../state/threads";
import { resolveSidebarThreadStatus } from "../components/Sidebar.logic";
import { SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SidebarContent, SidebarFooter } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { useVisibleThreadShells } from "../state/entities";
import { useAtomCommand } from "../state/use-atom-command";
import { resolveThreadRouteRef } from "../threadRoutes";
import { chatHistoryGroups } from "./chatHistory";
import { ModeSwitcher } from "./ModeSwitcher";
import { universalRemove } from "./state";

type Shell = ReturnType<typeof useVisibleThreadShells>[number];

function ChatRow({ thread, active }: { thread: Shell; active: boolean }) {
  const navigate = useNavigate();
  const [state, setState] = useState<"view" | "rename" | "delete">("view");
  const [title, setTitle] = useState(thread.title);
  const [busy, setBusy] = useState(false);
  const rename = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const remove = useAtomCommand(universalRemove, { reportFailure: false });
  const saveTitle = async (event: FormEvent) => {
    event.preventDefault();
    const next = title.trim();
    setState("view");
    if (!next || next === thread.title) {
      setTitle(thread.title);
      return;
    }
    const result = await rename({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, title: next },
    });
    if (result._tag === "Failure") {
      setTitle(thread.title);
      toastManager.add({ type: "error", title: "This chat could not be renamed. Try again." });
    }
  };
  const confirmDelete = async () => {
    if (busy) return;
    setBusy(true);
    const result = await remove({
      environmentId: thread.environmentId,
      input: { kind: "conversation", id: thread.id },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: "This chat could not be deleted. Try again." });
      return;
    }
    setState("view");
    if (active) void navigate({ to: "/universal/$section", params: { section: "chat" } });
  };
  if (state === "rename") {
    return (
      <form className="px-1 py-0.5" onSubmit={(event) => void saveTitle(event)}>
        <input
          autoFocus
          aria-label="Chat name"
          className="w-full rounded-md border border-input bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ring"
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={(event) => void saveTitle(event)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setTitle(thread.title);
              setState("view");
            }
          }}
        />
      </form>
    );
  }
  if (state === "delete") {
    return (
      <div
        className="rounded-md bg-accent/60 px-2 py-2 text-sm"
        role="group"
        aria-label="Delete chat"
      >
        <p className="mb-2">
          Delete this chat? Its messages can't be recovered. Saved Drive files stay.
        </p>
        <div className="flex gap-2">
          <Button
            size="xs"
            variant="destructive"
            disabled={busy}
            onClick={() => void confirmDelete()}
          >
            Delete
          </Button>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => setState("view")}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  const status = resolveSidebarThreadStatus(thread);
  const needsYou = status === "approval" || status === "input";
  const working = status === "working";
  return (
    <div
      className={cn(
        "group/chat flex min-h-8 items-center rounded-md hover:bg-accent/60",
        active && "bg-accent text-accent-foreground",
      )}
    >
      <Link
        to="/$environmentId/$threadId"
        params={{ environmentId: thread.environmentId, threadId: thread.id }}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pl-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
        {...(active ? { "aria-current": "page" as const } : {})}
      >
        <span className="truncate">{thread.title}</span>
        {needsYou ? (
          <span className="ml-auto shrink-0 text-xs text-warning">Needs you</span>
        ) : working ? (
          <span
            className="ml-auto size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
            role="img"
            aria-label="Working"
          />
        ) : null}
      </Link>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-label={`Actions for ${thread.title}`}
              className="mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded opacity-0 hover:bg-background/60 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring group-hover/chat:opacity-100 aria-expanded:opacity-100"
            />
          }
        >
          <EllipsisIcon className="size-4" aria-hidden />
        </MenuTrigger>
        <MenuPopup side="bottom" align="end">
          <MenuItem onClick={() => setState("rename")}>Rename</MenuItem>
          <MenuItem variant="destructive" onClick={() => setState("delete")}>
            Delete
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

export function ChatSidebar() {
  const threads = useVisibleThreadShells();
  const activeThreadId = useParams({
    strict: false,
    select: (params) => resolveThreadRouteRef(params)?.threadId ?? null,
  });
  const [query, setQuery] = useState("");
  // A rough clock is enough: only the day groups depend on it.
  const [nowMs, setNowMs] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the day groups right in a window left open overnight.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const groups = chatHistoryGroups(threads, nowMs, query);
  const hasChats = chatHistoryGroups(threads, 0, "").length > 0;
  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <ModeSwitcher mode="chat" />
      <div className="shrink-0 space-y-1 px-2 pb-2">
        <Link
          to="/universal/$section"
          params={{ section: "chat" }}
          className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <MessageSquarePlusIcon className="size-4" aria-hidden />
          New chat
        </Link>
        <label className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground focus-within:outline-2 focus-within:outline-ring">
          <SearchIcon className="size-4 shrink-0" aria-hidden />
          <span className="sr-only">Search chats</span>
          <input
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
            placeholder="Search chats"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      <SidebarContent className="min-h-0 flex-1 overflow-y-auto">
        <nav aria-label="Chat history" className="space-y-4 px-2 pb-3">
          {groups.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group.label}</h2>
              <ul>
                {group.threads.map((thread) => (
                  <li key={`${thread.environmentId}:${thread.id}`}>
                    <ChatRow thread={thread} active={thread.id === activeThreadId} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {groups.length === 0 ? (
            <p className="px-2 py-4 text-center text-sm text-muted-foreground">
              {hasChats ? "No chats match your search." : "Your chats will appear here."}
            </p>
          ) : null}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <Link
          to="/usage"
          activeProps={{ "aria-current": "page", className: "bg-accent" }}
          className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChartNoAxesColumnIcon className="size-4" aria-hidden />
          Usage
        </Link>
        <Link
          to="/settings"
          className="flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        >
          <SettingsIcon className="size-4" aria-hidden />
          Settings
        </Link>
      </SidebarFooter>
    </>
  );
}
