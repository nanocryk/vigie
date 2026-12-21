import { useEffect, useState } from "react";

import { CLAUDE_SECTION } from "@/claudeLogin";
import type { Client } from "@/client";
import { useSnapshot } from "@/components/useSnapshot";
import { navigate } from "@/route";
import { openSection } from "@/sectionsOpen";
import {
  type ServerStatus,
  certWarning,
  fetchServerStatus,
  loginWarning,
  onServerStatusChange,
} from "@/server";
import { reload, useNewVersion } from "@/version";

const UNREACHABLE_AFTER_MS = 30_000;

interface Problem {
  text: string;
  /** What a tap on the banner does; null when it only informs. */
  onTap: (() => void) | null;
}

const PROBLEM_BANNER =
  "w-full shrink-0 bg-destructive px-3 py-1.5 text-center text-sm voice-ui text-card";

function openClaudeLogin(): void {
  openSection(CLAUDE_SECTION);
  navigate({ kind: "settings" });
}

/** A server problem, else a new web build to reload. */
export function Banner({ client }: { client: Client }) {
  const problem = useServerProblem(client);
  const stale = useNewVersion();
  if (problem !== null) {
    return problem.onTap === null ? (
      <div className={PROBLEM_BANNER}>{problem.text}</div>
    ) : (
      <button type="button" onClick={problem.onTap} className={PROBLEM_BANNER}>
        {problem.text}
      </button>
    );
  }
  if (!stale) return null;
  return (
    <button
      type="button"
      onClick={reload}
      className="w-full shrink-0 bg-primary px-3 py-1.5 text-sm voice-ui text-primary-foreground"
    >
      New version available: tap to reload
    </button>
  );
}

/**
 * Under the shim: a server gone for a while, or one running a previous build.
 * Anywhere: a Claude login, else a TLS certificate, about to expire.
 */
function useServerProblem(client: Client): Problem | null {
  const open = useSnapshot(client).status === "open";
  const [server, setServer] = useState<ServerStatus | null>(null);
  const [unreachable, setUnreachable] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const refresh = () => {
      fetchServerStatus()
        .then((fresh) => {
          if (!cancelled) setServer(fresh);
        })
        .catch((err: unknown) => console.warn("server status failed", err));
    };
    refresh();
    const unsubscribe = onServerStatusChange(refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [open]);

  useEffect(() => {
    if (open) return;
    // Hidden time does not count: a resumed page reconnects before the delay ends.
    let timer: number | null = null;
    const arm = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer =
        document.visibilityState === "visible"
          ? window.setTimeout(() => setUnreachable(true), UNREACHABLE_AFTER_MS)
          : null;
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      document.removeEventListener("visibilitychange", arm);
      if (timer !== null) window.clearTimeout(timer);
      setUnreachable(false);
    };
  }, [open]);

  if (server === null) return null;
  if (server.supervised && unreachable) {
    return {
      text: "Server unreachable for 30 s: if it was restarting, it likely needs manual intervention",
      onTap: null,
    };
  }
  if (server.supervised && server.staleCopy) {
    return { text: "Restart ran the previous build: copying the new one failed", onTap: null };
  }
  if (server.loginExpiresSoon !== null) {
    return { text: loginWarning(server.loginExpiresSoon, Date.now()), onTap: openClaudeLogin };
  }
  if (server.certExpiresSoon === null) return null;
  return { text: certWarning(server.certExpiresSoon, Date.now()), onTap: null };
}
