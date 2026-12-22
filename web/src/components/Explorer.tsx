import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { Client } from "@/client";
import { type DiffFocus, DiffView, PANEL } from "@/components/DiffView";
import { Markdown } from "@/components/Markdown";
import { Header, HomeButton, NeedsYouColumn } from "@/components/TopBar";
import { useNow } from "@/components/useNow";
import { useSnapshot } from "@/components/useSnapshot";
import {
  type AttachmentGroup,
  type Entry,
  type ExplorerTab,
  type FileView,
  type Listing,
  type Place,
  type Places,
  activeTab,
  canGoUp,
  changeExplorer,
  closeTab,
  crumbs,
  explorerState,
  fetchFile,
  fetchListing,
  fetchPlaces,
  goUp,
  joinPath,
  makeFolder,
  newFreeTab,
  pruneSessionTabs,
  downloadUrl,
  rawUrl,
  revealPath,
  selectTab,
  sessionPlaces,
  stepAttachment,
  updateTab,
  upSteps,
  useExplorer,
} from "@/files";
import { folderName, formatAgo, sessionTitle } from "@/format";
import { splitFrontMatter } from "@/frontMatter";
import {
  type FolderMarks,
  type GutterMarks,
  type RowMark,
  baseName,
  fetchFileDiff,
  fetchStatus,
  folderMarks,
  gutterMarks,
  repoRoot,
} from "@/git";
import { highlightLines, languageFromPath } from "@/highlight";
import { requestMove } from "@/moves";
import { goHome, navigate, pushEntry, routeHash } from "@/route";
import type { SessionView } from "@/wire";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Past this, text shows plain: highlighting a huge file stalls a phone. */
const HIGHLIGHT_MAX_CHARS = 256 * 1024;

const TOOL =
  "voice-ui hover:bg-muted flex items-center gap-1.5 rounded-[5px] border px-2.5 py-1.5 text-sm disabled:opacity-50";
const ROW = "hover:bg-muted flex w-full items-center gap-3 px-3 py-2.5 text-left";

// ---- Icons ----

function Icon({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${/\bsize-/.test(className) ? "" : "size-5"} ${className}`}
    >
      {children}
    </svg>
  );
}

export const FolderIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </Icon>
);
export const FileIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </Icon>
);
const DownloadIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />
  </Icon>
);
const ImageIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="m21 16-5-5-8 9" />
  </Icon>
);
const DriveIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <rect x="3" y="13" width="18" height="7" rx="2" />
    <path d="M5 13 7.5 5h9L19 13" />
    <path d="M7 16.5h.01" />
  </Icon>
);
const ChatIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M4 5h16v11H9l-5 4z" />
  </Icon>
);
const PlacesIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </Icon>
);
const PlusIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
export const CloseIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);
export const PaperclipIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" />
  </Icon>
);
export const ChevronIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
);
export const DiffIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M12 4v7M8.5 7.5h7" />
    <path d="M8.5 17h7" />
    <path d="M5 21h14" />
  </Icon>
);
const EyeIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

const CopyIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </Icon>
);
const RevealIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M21 11V9a2 2 0 0 0-2-2h-8L9 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h6" />
    <path d="M15 14h6v6M21 14l-7 7" />
  </Icon>
);
const CheckIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico"]);

function isImageName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot > 0 && IMAGE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

function isMarkdown(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

// ---- Tabs ----

function tabTitle(tab: ExplorerTab, sessions: readonly SessionView[] | null): string {
  const owner = tab.owner;
  if (owner.kind === "session") {
    const session = sessions?.find((candidate) => candidate.id === owner.session);
    return session === undefined ? folderName(owner.root) : sessionTitle(session);
  }
  return tab.folder === null ? "Places" : folderName(tab.folder);
}

function tabDetail(tab: ExplorerTab): string {
  return tab.folder ?? "Drives and folders";
}

function TabIcon({ tab, className }: { tab: ExplorerTab; className?: string }) {
  if (tab.owner.kind === "session") return <ChatIcon className={className} />;
  return tab.folder === null ? (
    <PlacesIcon className={className} />
  ) : (
    <FolderIcon className={className} />
  );
}

function TabSwitcher({
  tabs,
  active,
  sessions,
}: {
  tabs: ExplorerTab[];
  active: ExplorerTab;
  sessions: readonly SessionView[] | null;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target) === true) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, { passive: true });
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const free = tabs.filter((tab) => tab.owner.kind === "free");
  const sessionTabs = tabs.filter((tab) => tab.owner.kind === "session");
  const entry = (tab: ExplorerTab, closable: boolean) => {
    const current = tab.id === active.id;
    return (
      <li key={tab.id} className="flex items-stretch">
        <button
          type="button"
          onClick={() => {
            changeExplorer((state) => selectTab(state, tab.id));
            setOpen(false);
          }}
          className={`flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left hover:bg-muted ${current ? "bg-primary/10" : ""}`}
        >
          <TabIcon
            tab={tab}
            className={
              tab.owner.kind === "session"
                ? "text-mode-plan"
                : current
                  ? "text-primary"
                  : "text-muted-foreground"
            }
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm voice-ui">{tabTitle(tab, sessions)}</span>
            <span className="block truncate text-xs voice-code text-muted-foreground">
              {tabDetail(tab)}
            </span>
          </span>
        </button>
        <button
          type="button"
          disabled={!closable}
          aria-label={`Close ${tabTitle(tab, sessions)}`}
          onClick={() => changeExplorer((state) => closeTab(state, tab.id))}
          className="px-3 text-muted-foreground hover:bg-muted hover:text-foreground disabled:invisible"
        >
          <CloseIcon className="size-4" />
        </button>
      </li>
    );
  };

  return (
    <div ref={root} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`${TOOL} max-w-full bg-card`}
      >
        <TabIcon
          tab={active}
          className={active.owner.kind === "session" ? "text-mode-plan" : "text-primary"}
        />
        <span className="truncate">{tabTitle(active, sessions)}</span>
        {tabs.length > 1 && (
          <span className="rounded-full bg-muted px-1.5 text-[0.6875rem] text-muted-foreground">
            {tabs.length}
          </span>
        )}
        <ChevronIcon className="size-4 text-muted-foreground" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-full left-0 z-30 mt-1 max-h-[70dvh] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-[5px] border bg-background shadow-lg"
        >
          <p className="px-3 pt-2 pb-1 text-xs voice-ui text-muted-foreground">Tabs</p>
          <ul>{free.map((tab) => entry(tab, free.length > 1))}</ul>
          {sessionTabs.length > 0 && (
            <>
              <p className="border-t px-3 pt-2 pb-1 text-xs voice-ui text-muted-foreground">
                Session tabs
              </p>
              <ul>{sessionTabs.map((tab) => entry(tab, true))}</ul>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              changeExplorer(newFreeTab);
              setOpen(false);
            }}
            className="flex w-full items-center gap-3 border-t px-3 py-2.5 text-sm voice-ui text-primary hover:bg-muted"
          >
            <PlusIcon />
            New tab
          </button>
        </div>
      )}
    </div>
  );
}

// ---- Places ----

function PlaceRow({
  place,
  icon,
  detail,
  go,
}: {
  place: Place;
  icon: ReactNode;
  detail: string | null;
  go: (path: string) => void;
}) {
  return (
    <li>
      <button type="button" onClick={() => go(place.path)} className={ROW}>
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block truncate voice-ui">{place.label}</span>
          {detail !== null && (
            <span className="block truncate text-xs voice-code text-muted-foreground">
              {detail}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function PlacesSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h2 className="px-1 text-xs voice-ui tracking-wide text-muted-foreground uppercase">
        {title}
      </h2>
      <ul className="divide-y overflow-hidden rounded-[5px] border bg-card">{children}</ul>
    </section>
  );
}

function PlacesView({
  sessions,
  go,
}: {
  sessions: readonly SessionView[] | null;
  go: (path: string) => void;
}) {
  const [places, setPlaces] = useState<Places | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetchPlaces()
      .then(setPlaces)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);
  const fromSessions = useMemo(() => sessionPlaces(sessions ?? []), [sessions]);

  return (
    <div className={`${PANEL} space-y-5 p-3`}>
      {error !== null && <p className="text-sm voice-ui text-destructive">{error}</p>}
      {places !== null && places.drives.length > 0 && (
        <section className="space-y-1">
          <h2 className="px-1 text-xs voice-ui tracking-wide text-muted-foreground uppercase">
            Drives
          </h2>
          <div className="flex flex-wrap gap-2">
            {places.drives.map((drive) => (
              <button
                key={drive.path}
                type="button"
                onClick={() => go(drive.path)}
                className="flex items-center gap-2 rounded-[5px] border bg-card px-3 py-2.5 voice-ui hover:bg-muted"
              >
                <DriveIcon className="text-muted-foreground" />
                {drive.label}
              </button>
            ))}
          </div>
        </section>
      )}
      {fromSessions.length > 0 && (
        <PlacesSection title="Sessions">
          {fromSessions.map((place) => (
            <PlaceRow
              key={place.path}
              place={place}
              icon={<ChatIcon className="text-mode-plan" />}
              detail={place.path}
              go={go}
            />
          ))}
        </PlacesSection>
      )}
      {places !== null && places.folders.length > 0 && (
        <PlacesSection title="Folders">
          {places.folders.map((place) => (
            <PlaceRow
              key={place.path}
              place={place}
              icon={<FolderIcon className="text-primary" />}
              detail={place.path}
              go={go}
            />
          ))}
        </PlacesSection>
      )}
      {places === null && error === null && (
        <p className="text-sm voice-ui text-muted-foreground">Loading...</p>
      )}
    </div>
  );
}

// ---- Folder ----

function Breadcrumb({ folder, go }: { folder: string | null; go: (path: string | null) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = strip.current;
    if (element !== null) element.scrollLeft = element.scrollWidth;
  }, [folder]);
  const segments = folder === null ? [] : crumbs(folder);
  return (
    <div
      ref={strip}
      className="flex min-w-0 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto text-sm voice-ui whitespace-nowrap"
    >
      <button
        type="button"
        aria-label="Places"
        onClick={() => go(null)}
        className={`flex shrink-0 items-center rounded-[5px] p-1.5 hover:bg-muted ${folder === null ? "text-primary" : "text-muted-foreground"}`}
      >
        <PlacesIcon className="size-4" />
      </button>
      {segments.map((crumb, index) => {
        const last = index === segments.length - 1;
        return (
          <span key={crumb.path} className="flex shrink-0 items-center">
            <span className="px-0.5 text-muted-foreground/60">›</span>
            <button
              type="button"
              disabled={last}
              onClick={() => go(crumb.path)}
              className={`rounded-[5px] px-1.5 py-1 ${last ? "font-medium text-foreground" : "text-muted-foreground hover:bg-muted"}`}
            >
              {crumb.label}
            </button>
          </span>
        );
      })}
    </div>
  );
}

const ROW_MARK: Record<RowMark, string> = {
  added: "inset 3px 0 0 var(--color-git-added)",
  modified: "inset 3px 0 0 var(--color-git-modified)",
};

function EntryRow({
  entry,
  mark,
  now,
  open,
}: {
  entry: Entry;
  /** Pending git changes in this file, or inside this folder. */
  mark: RowMark | undefined;
  now: number;
  open: (entry: Entry) => void;
}) {
  const icon =
    entry.kind === "dir" ? (
      <FolderIcon className="text-primary" />
    ) : isImageName(entry.name) ? (
      <ImageIcon className="text-mode-accept" />
    ) : (
      <FileIcon className="text-muted-foreground" />
    );
  const meta = [
    entry.size === null ? null : formatSize(entry.size),
    entry.modified === null ? null : formatAgo(entry.modified, now),
  ].filter((part) => part !== null);
  return (
    <li>
      <button
        type="button"
        onClick={() => open(entry)}
        style={{ boxShadow: mark === undefined ? undefined : ROW_MARK[mark] }}
        className={`${ROW} ${entry.hidden ? "opacity-55" : ""}`}
      >
        {icon}
        <span className="min-w-0 flex-1 truncate voice-ui">{entry.name}</span>
        <span className="shrink-0 text-xs voice-ui text-muted-foreground">{meta.join(" · ")}</span>
      </button>
    </li>
  );
}

function NewFolderRow({
  parent,
  done,
}: {
  parent: string;
  done: (created: string | null) => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    makeFolder(parent, name)
      .then(done)
      .catch((err: unknown) => {
        setError(errorMessage(err));
        setBusy(false);
      });
  };
  return (
    <li className="bg-primary/5 px-3 py-2">
      <form onSubmit={submit} className="flex items-center gap-2">
        <FolderIcon className="text-primary" />
        <input
          autoFocus
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") done(null);
          }}
          placeholder="Folder name"
          aria-label="New folder name"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-[5px] border bg-background px-2 py-1.5 text-base voice-ui outline-none focus:ring-2 focus:ring-ring"
        />
        <button
          type="submit"
          disabled={busy || name.trim() === ""}
          className="rounded-[5px] bg-primary px-3 py-1.5 text-sm voice-ui text-primary-foreground disabled:opacity-50"
        >
          Create
        </button>
        <button
          type="button"
          aria-label="Cancel"
          onClick={() => done(null)}
          className="rounded-[5px] p-1.5 text-muted-foreground hover:bg-muted"
        >
          <CloseIcon className="size-4" />
        </button>
      </form>
      {error !== null && <p className="mt-1 pl-8 text-xs voice-ui text-destructive">{error}</p>}
    </li>
  );
}

function FolderView({
  tab,
  showHidden,
  creating,
  onCreated,
  go,
  openFile,
  openDiff,
}: {
  tab: ExplorerTab & { folder: string };
  showHidden: boolean;
  creating: boolean;
  onCreated: () => void;
  go: (path: string | null) => void;
  openFile: (path: string) => void;
  /** Opens the diff of `root`, scrolled to `focus`. */
  openDiff: (root: string, focus: DiffFocus) => void;
}) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [marks, setMarks] = useState<(FolderMarks & { root: string }) | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      fetchStatus(tab.folder)
        .then((status) => {
          if (!alive) return;
          setMarks(
            status.root === null ? null : { ...folderMarks(status, tab.folder), root: status.root },
          );
        })
        .catch(() => {});
    };
    load();
    const wake = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", wake);
    };
  }, [tab.folder, reload]);
  const now = useNow();
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = useRef(tab.scroll);
  const restored = useRef(false);

  useEffect(() => {
    let alive = true;
    setError(null);
    fetchListing(tab.folder)
      .then((result) => {
        if (alive) setListing(result);
      })
      .catch((err: unknown) => {
        if (alive) setError(errorMessage(err));
      });
    return () => {
      alive = false;
    };
  }, [tab.folder, reload]);

  // Back to where the list was, once, when it first shows.
  useLayoutEffect(() => {
    if (listing === null || restored.current) return;
    restored.current = true;
    if (scroller.current !== null) scroller.current.scrollTop = scroll.current;
  }, [listing]);

  // The scroll position is kept in the tab when the view goes away or the page hides.
  const { id, folder } = tab;
  useEffect(() => {
    const keep = () =>
      changeExplorer((state) =>
        state.tabs.some((candidate) => candidate.id === id && candidate.folder === folder)
          ? updateTab(state, id, { scroll: scroll.current })
          : state,
      );
    const onHide = () => {
      if (document.visibilityState === "hidden") keep();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      keep();
    };
  }, [id, folder]);

  const shown = (listing?.entries ?? []).filter((entry) => showHidden || !entry.hidden);
  const hiddenCount = (listing?.entries.length ?? 0) - shown.length;
  const open = (entry: Entry) => {
    if (listing === null) return;
    const path = joinPath(listing.path, entry.name);
    if (entry.kind === "dir") go(path);
    else openFile(path);
  };

  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        scroll.current = event.currentTarget.scrollTop;
      }}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <div className={`${PANEL} p-3`}>
        {error !== null && (
          <div className="space-y-2 rounded-[5px] border p-3">
            <p className="text-sm voice-ui text-destructive">{error}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setReload((count) => count + 1)}
                className={TOOL}
              >
                Retry
              </button>
              <button type="button" onClick={() => go(null)} className={TOOL}>
                <PlacesIcon className="size-4" />
                Places
              </button>
            </div>
          </div>
        )}
        {listing === null && error === null && (
          <p className="text-sm voice-ui text-muted-foreground">Loading...</p>
        )}
        {listing !== null && error === null && (
          <ul className="divide-y overflow-hidden rounded-[5px] border bg-card">
            {creating && (
              <NewFolderRow
                parent={listing.path}
                done={(created) => {
                  onCreated();
                  if (created !== null) setReload((count) => count + 1);
                }}
              />
            )}
            {listing.parent !== null && (
              <li>
                <button
                  type="button"
                  onClick={() => go(listing.parent)}
                  className={`${ROW} text-muted-foreground`}
                >
                  <FolderIcon />
                  <span className="voice-ui">..</span>
                </button>
              </li>
            )}
            {shown.map((entry) => (
              <EntryRow
                key={entry.name}
                entry={entry}
                mark={marks?.rows.get(entry.name)}
                now={now}
                open={open}
              />
            ))}
            {marks?.deleted.map((path) => (
              <li key={`deleted:${path}`}>
                <button
                  type="button"
                  onClick={() => openDiff(marks.root, { path, line: null })}
                  title="Deleted: show in the diff"
                  style={{ boxShadow: "inset 3px 0 0 var(--color-git-deleted)" }}
                  className={`${ROW} bg-git-deleted/15 hover:bg-git-deleted/25`}
                >
                  <FileIcon className="text-git-deleted" />
                  <span className="min-w-0 flex-1 truncate voice-ui text-muted-foreground">
                    {baseName(path)}
                  </span>
                  <span className="shrink-0 text-xs voice-ui text-git-deleted">deleted</span>
                </button>
              </li>
            ))}
            {shown.length === 0 && (marks?.deleted.length ?? 0) === 0 && !creating && (
              <li className="px-3 py-6 text-center text-sm voice-ui text-muted-foreground">
                {hiddenCount > 0 ? `Only hidden items (${hiddenCount})` : "Empty folder"}
              </li>
            )}
          </ul>
        )}
        {listing !== null && hiddenCount > 0 && shown.length > 0 && (
          <p className="px-1 pt-2 text-xs voice-ui text-muted-foreground">
            {hiddenCount} hidden {hiddenCount === 1 ? "item" : "items"}
          </p>
        )}
      </div>
    </div>
  );
}

// ---- File viewer ----

const FLASH_MS = 1600;

/** The number cell's marks as inset shadows, so marked and plain cells keep one size. */
function markShadow(line: number, count: number, marks: GutterMarks | null): string | undefined {
  if (marks === null) return undefined;
  const shadows: string[] = [];
  if (marks.added.has(line)) shadows.push("inset 3px 0 0 var(--color-git-added)");
  if (marks.modified.has(line)) shadows.push("inset 3px 0 0 var(--color-git-modified)");
  if (marks.removedAbove.has(line)) shadows.push("inset 0 2px 0 var(--color-git-deleted)");
  if (line === count && marks.removedAbove.has(count + 1)) {
    shadows.push("inset 0 -2px 0 var(--color-git-deleted)");
  }
  return shadows.length === 0 ? undefined : shadows.join(", ");
}

function isMarked(line: number, count: number, marks: GutterMarks): boolean {
  return (
    marks.added.has(line) ||
    marks.modified.has(line) ||
    marks.removedAbove.has(line) ||
    (line === count && marks.removedAbove.has(count + 1))
  );
}

function TextBody({
  path,
  text,
  marks,
  target,
  onMark,
}: {
  path: string;
  text: string;
  /** Pending git changes to mark in the line-number column. */
  marks: GutterMarks | null;
  /** A line to bring into view and flash. */
  target: number | null;
  /** A marked line number was tapped. */
  onMark: (line: number) => void;
}) {
  const lines = useMemo(() => {
    const language = text.length <= HIGHLIGHT_MAX_CHARS ? languageFromPath(path) : null;
    return highlightLines(text, language) ?? null;
  }, [path, text]);
  const plain = useMemo(() => (lines === null ? text.split("\n") : null), [lines, text]);
  const count = lines?.length ?? plain?.length ?? 0;
  const body = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState<number | null>(null);

  useLayoutEffect(() => {
    if (target === null) return;
    body.current?.querySelector(`[data-line="${target}"]`)?.scrollIntoView({ block: "center" });
    setFlash(target);
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [target]);

  return (
    <div ref={body} className="grid grid-cols-[auto_1fr] text-[0.8125rem] leading-5 voice-code">
      {Array.from({ length: count }, (_, index) => {
        const number = index + 1;
        const lit = flash === number ? "bg-git-modified/25" : "";
        return (
          <div key={index} className="contents">
            {marks !== null && isMarked(number, count, marks) ? (
              <button
                type="button"
                data-line={number}
                onClick={() => onMark(number)}
                title="Show in the diff"
                style={{ boxShadow: markShadow(number, count, marks) }}
                className={`cursor-pointer border-r pr-2 pl-3 text-right text-muted-foreground transition-colors duration-700 select-none hover:text-primary hover:underline ${lit}`}
              >
                {number}
              </button>
            ) : (
              <span
                data-line={number}
                className={`border-r pr-2 pl-3 text-right text-muted-foreground/60 transition-colors duration-700 select-none ${lit}`}
              >
                {number}
              </span>
            )}
            {lines !== null ? (
              <span
                className={`pr-3 pl-3 break-all whitespace-pre-wrap transition-colors duration-700 ${lit}`}
                dangerouslySetInnerHTML={{ __html: lines[index] ?? "" }}
              />
            ) : (
              <span
                className={`pr-3 pl-3 break-all whitespace-pre-wrap transition-colors duration-700 ${lit}`}
              >
                {plain?.[index] ?? ""}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ImageBody({ path, size }: { path: string; size: number }) {
  const [dimensions, setDimensions] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-2 p-3">
      {failed ? (
        <p className="text-sm voice-ui text-muted-foreground">Cannot display this image.</p>
      ) : (
        <img
          src={rawUrl(path)}
          alt={folderName(path)}
          onLoad={(event) =>
            setDimensions(
              `${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`,
            )
          }
          onError={() => setFailed(true)}
          className="max-h-[70dvh] max-w-full rounded-[5px] border bg-[repeating-conic-gradient(#8881_0_25%,transparent_0_50%)] bg-[length:16px_16px] object-contain"
        />
      )}
      <p className="text-xs voice-ui text-muted-foreground">
        {[dimensions, formatSize(size)].filter((part) => part !== null).join(", ")}
      </p>
    </div>
  );
}

/** Travel before a touch counts as a slide or a scroll. */
const SLIDE_SLOP_PX = 10;
/** Travel past which a released slide switches file. */
const SLIDE_SWITCH_PX = 64;
/** Share of the travel shown past the first or the last file. */
const SLIDE_EDGE_RESIST = 0.25;
const SLIDE_BACK = "transform 200ms ease-out";

type Step = -1 | 1;

/** Whether `target`, under `surface`, sits in something that scrolls sideways. */
function scrollsSideways(target: EventTarget | null, surface: HTMLElement): boolean {
  for (
    let node = target instanceof Element ? target : null;
    node !== null && node !== surface;
    node = node.parentElement
  ) {
    if (node.scrollWidth <= node.clientWidth) continue;
    const overflow = getComputedStyle(node).overflowX;
    if (overflow === "auto" || overflow === "scroll") return true;
  }
  return false;
}

/**
 * A sideways touch drag on the element `surface` is attached to: `offset`
 * follows the finger, and a release past the threshold calls `onStep` when
 * `canStep` allows that direction.
 */
function useSlide(canStep: (step: Step) => boolean, onStep: (step: Step) => void) {
  const surface = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const latest = useRef({ canStep, onStep });
  useLayoutEffect(() => {
    latest.current = { canStep, onStep };
  });

  useEffect(() => {
    const element = surface.current;
    if (element === null) return;
    let active: number | null = null;
    let sliding = false;
    let startX = 0;
    let startY = 0;
    const stepOf = (dx: number): Step => (dx < 0 ? 1 : -1);
    const down = (event: PointerEvent) => {
      if (active !== null || !event.isPrimary || event.pointerType === "mouse") return;
      const { canStep } = latest.current;
      if (!canStep(-1) && !canStep(1)) return;
      if (scrollsSideways(event.target, element)) return;
      active = event.pointerId;
      sliding = false;
      startX = event.clientX;
      startY = event.clientY;
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== active) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (!sliding) {
        if (Math.hypot(dx, dy) < SLIDE_SLOP_PX) return;
        if (Math.abs(dx) <= Math.abs(dy)) {
          active = null;
          return;
        }
        sliding = true;
        element.setPointerCapture(event.pointerId);
        setDragging(true);
      }
      setOffset(latest.current.canStep(stepOf(dx)) ? dx : dx * SLIDE_EDGE_RESIST);
    };
    const finish = (event: PointerEvent, released: boolean) => {
      if (event.pointerId !== active) return;
      active = null;
      if (element.hasPointerCapture(event.pointerId)) {
        element.releasePointerCapture(event.pointerId);
      }
      if (!sliding) return;
      sliding = false;
      setDragging(false);
      setOffset(0);
      const dx = event.clientX - startX;
      const { canStep, onStep } = latest.current;
      if (released && Math.abs(dx) >= SLIDE_SWITCH_PX && canStep(stepOf(dx))) onStep(stepOf(dx));
    };
    const up = (event: PointerEvent) => finish(event, true);
    const cancel = (event: PointerEvent) => finish(event, false);
    element.addEventListener("pointerdown", down, { passive: true });
    element.addEventListener("pointermove", move, { passive: true });
    element.addEventListener("pointerup", up, { passive: true });
    element.addEventListener("pointercancel", cancel, { passive: true });
    return () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", cancel);
    };
  }, []);

  return { surface, offset, dragging };
}

const STEP_BUTTON =
  "flex size-7 items-center justify-center rounded-[5px] text-base hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent";

const OUTCOME_MS = 1500;

/** An icon button running `action`, showing a check or a cross for a moment after. */
function ActionButton({
  label,
  icon,
  action,
}: {
  label: string;
  icon: ReactNode;
  action: () => Promise<void>;
}) {
  const [outcome, setOutcome] = useState<{ ok: boolean; title: string } | null>(null);
  useEffect(() => {
    if (outcome === null) return;
    const timer = setTimeout(() => setOutcome(null), OUTCOME_MS);
    return () => clearTimeout(timer);
  }, [outcome]);
  const run = () => {
    action().then(
      () => setOutcome({ ok: true, title: label }),
      (err: unknown) => setOutcome({ ok: false, title: `${label}: ${errorMessage(err)}` }),
    );
  };
  return (
    <button
      type="button"
      onClick={run}
      aria-label={label}
      title={outcome?.title ?? label}
      className={`${STEP_BUTTON} text-muted-foreground hover:text-foreground`}
    >
      {outcome === null ? (
        icon
      ) : outcome.ok ? (
        <CheckIcon className="size-4 text-git-added" />
      ) : (
        <CloseIcon className="size-4 text-destructive" />
      )}
    </button>
  );
}

async function copyText(text: string): Promise<void> {
  // Undefined outside secure contexts, whatever the DOM types say.
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (clipboard === undefined) throw new Error("no clipboard on this connection");
  await clipboard.writeText(text);
}

/** Copy path and Open in file manager, for a folder or a file. */
function PathActions({ path }: { path: string }) {
  return (
    <div className="flex shrink-0 items-center">
      <ActionButton
        label="Copy path"
        icon={<CopyIcon className="size-4" />}
        action={() => copyText(path)}
      />
      <ActionButton
        label="Open in file manager"
        icon={<RevealIcon className="size-4" />}
        action={() => revealPath(path)}
      />
    </div>
  );
}

/** A markdown file rendered, its front matter as a table above the text. */
function MarkdownBody({ text }: { text: string }) {
  const front = useMemo(() => splitFrontMatter(text), [text]);
  if (front === null) return <Markdown text={text} />;
  return (
    <>
      <div className="mb-4 rounded-[5px] border px-3 py-1 text-xs">
        <table className="w-full border-collapse">
          <tbody>
            {front.entries.map(({ name, value }, index) => (
              <tr key={index} className="border-b last:border-b-0">
                <th
                  scope="row"
                  className="py-1.5 pr-4 text-left align-top voice-ui font-normal whitespace-nowrap text-muted-foreground"
                >
                  {name}
                </th>
                <td className="w-full py-1.5 align-top wrap-anywhere whitespace-pre-wrap">
                  {value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Markdown text={front.body} />
    </>
  );
}

function FileViewer({
  path,
  line,
  backTo,
  close,
  onJumped,
  showInDiff,
  attachments,
  onStep,
}: {
  path: string;
  /** A line to bring into view and flash once shown. */
  line: number | null;
  /** Where closing leads: `Folder` or `Diff`. */
  backTo: string;
  close: () => void;
  /** The jump to `line` is taken; the tab stops asking for it. */
  onJumped: () => void;
  /** Opens the diff of `root` at the repository path `path`, line `line`. */
  showInDiff: (root: string, focus: DiffFocus) => void;
  /** The attachment row the file was opened from. */
  attachments: AttachmentGroup | null;
  /** Opens the file at `index` of `attachments`. */
  onStep: (index: number) => void;
}) {
  const group = attachments !== null && attachments.paths.length > 1 ? attachments : null;
  const canStep = (step: Step) => {
    if (group === null) return false;
    const next = group.index + step;
    return next >= 0 && next < group.paths.length;
  };
  const step = (by: Step) => {
    if (group !== null && canStep(by)) onStep(group.index + by);
  };
  const slide = useSlide(canStep, step);

  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  const stepping = group !== null;
  useEffect(() => {
    if (!stepping) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
      if (by === null) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input, textarea, select") !== null)
      ) {
        return;
      }
      event.preventDefault();
      stepRef.current(by);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [stepping]);

  const [view, setView] = useState<FileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target] = useState(line);
  // A line to reach shows the source, which has line numbers.
  const [raw, setRaw] = useState(line !== null);
  const [changes, setChanges] = useState<{ root: string; path: string; marks: GutterMarks } | null>(
    null,
  );

  const jumpedRef = useRef(onJumped);
  useEffect(() => {
    jumpedRef.current = onJumped;
  });
  useEffect(() => {
    if (target !== null) jumpedRef.current();
  }, [target]);

  useEffect(() => {
    let alive = true;
    setChanges(null);
    fetchFileDiff(path)
      .then((found) => {
        if (!alive) return;
        setChanges(
          found === null
            ? null
            : { root: found.root, path: found.file.path, marks: gutterMarks(found.file) },
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [path]);

  useEffect(() => {
    let alive = true;
    setView(null);
    setError(null);
    fetchFile(path)
      .then((result) => {
        if (alive) setView(result);
      })
      .catch((err: unknown) => {
        if (alive) setError(errorMessage(err));
      });
    return () => {
      alive = false;
    };
  }, [path]);
  const markdown = isMarkdown(path) && view?.kind === "text";

  return (
    <>
      <div className="shrink-0 border-b px-3 py-1.5">
        <div className={`${PANEL} flex items-center gap-2`}>
          <button
            type="button"
            onClick={close}
            aria-label={`Back to the ${backTo.toLowerCase()}`}
            className="shrink-0 rounded-[5px] px-2 py-1 text-sm voice-ui text-primary hover:bg-muted"
          >
            &lsaquo; {backTo}
          </button>
          <span className="min-w-0 flex-1 truncate text-sm voice-ui font-medium" title={path}>
            {folderName(path)}
          </span>
          {group !== null && (
            <div className="flex shrink-0 items-center text-xs voice-ui">
              <button
                type="button"
                disabled={!canStep(-1)}
                onClick={() => step(-1)}
                aria-label="Previous attachment"
                className={STEP_BUTTON}
              >
                &lsaquo;
              </button>
              <span className="px-1 text-muted-foreground tabular-nums">
                {group.index + 1}/{group.paths.length}
              </span>
              <button
                type="button"
                disabled={!canStep(1)}
                onClick={() => step(1)}
                aria-label="Next attachment"
                className={STEP_BUTTON}
              >
                &rsaquo;
              </button>
            </div>
          )}
          {markdown && (
            <div className="flex shrink-0 overflow-hidden rounded-[5px] border text-xs">
              {(["Rendered", "Raw"] as const).map((choice) => {
                const on = (choice === "Raw") === raw;
                return (
                  <button
                    key={choice}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setRaw(choice === "Raw")}
                    className={`px-2.5 py-1 voice-ui ${on ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                  >
                    {choice}
                  </button>
                );
              })}
            </div>
          )}
          <PathActions path={path} />
          <a
            href={downloadUrl(path)}
            download={folderName(path)}
            aria-label="Download"
            title="Download"
            className={STEP_BUTTON}
          >
            <DownloadIcon className="size-4" />
          </a>
        </div>
      </div>
      <div
        ref={slide.surface}
        className={`min-h-0 flex-1 overflow-auto overscroll-contain ${group !== null ? "touch-pan-y" : ""}`}
      >
        <div
          className={PANEL}
          style={{
            transform: slide.offset === 0 ? undefined : `translateX(${slide.offset}px)`,
            transition: slide.dragging ? undefined : SLIDE_BACK,
          }}
        >
          {error !== null && <p className="p-3 text-sm voice-ui text-destructive">{error}</p>}
          {view === null && error === null && (
            <p className="p-3 text-sm voice-ui text-muted-foreground">Loading...</p>
          )}
          {view?.kind === "text" && view.truncated && (
            <p className="bg-gauge-glow/15 px-3 py-1.5 text-xs voice-ui">
              Showing the first 2 MB of {formatSize(view.size)}.
            </p>
          )}
          {view?.kind === "text" &&
            (markdown && !raw ? (
              <div className="p-4">
                <MarkdownBody text={view.text} />
              </div>
            ) : (
              <div className="py-2">
                <TextBody
                  path={view.path}
                  text={view.text}
                  marks={changes?.marks ?? null}
                  target={target}
                  onMark={(line) => {
                    if (changes !== null) showInDiff(changes.root, { path: changes.path, line });
                  }}
                />
              </div>
            ))}
          {view?.kind === "image" && <ImageBody path={view.path} size={view.size} />}
          {view?.kind === "binary" && (
            <div className="flex flex-col items-center gap-2 p-8 text-center text-sm voice-ui text-muted-foreground">
              <FileIcon className="size-8" />
              <p>This file cannot be displayed.</p>
              <p className="text-xs">{formatSize(view.size)}</p>
              <a href={downloadUrl(path)} download={folderName(path)} className={`${TOOL} mt-2`}>
                <DownloadIcon className="size-4" />
                Download
              </a>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ---- Page ----

const UP_ENTRY = "vigie-explorer-up";
/** Marks an explorer entry whose back leaves the explorer until the user moves inside it. */
const BACK_LEAVES = "vigie-explorer-back-leaves";

/** Opens the explorer so that back returns to the screen before, as for an attachment. */
export function navigateBackLeaves(): void {
  pushEntry({ [BACK_LEAVES]: true }, routeHash({ kind: "files" }));
}

function entryBackLeaves(): boolean {
  const state: unknown = history.state;
  return typeof state === "object" && state !== null && Reflect.get(state, BACK_LEAVES) === true;
}

/** How many up entries stand on top of the explorer's own history entry. */
function upEntries(): number {
  const state: unknown = history.state;
  if (typeof state !== "object" || state === null) return 0;
  const count: unknown = Reflect.get(state, UP_ENTRY);
  return typeof count === "number" && Number.isInteger(count) && count > 0 ? count : 0;
}

/**
 * The system back button goes up a level: one history entry per level stands
 * on top of the explorer's own, each pop going up once. Entries are only added
 * right after a tap: Chrome skips on back an entry added without one, which
 * rules out putting an entry back from the pop itself. Returns the Home action,
 * whose own pops are not taken for going up.
 */
function useBackGoesUp(steps: number): () => void {
  const leaving = useRef(false);
  const backLeaves = useRef(entryBackLeaves());
  const arrival = useRef(steps);
  useEffect(() => {
    if (steps !== arrival.current) backLeaves.current = false;
    if (backLeaves.current) return;
    for (let count = upEntries(); count < steps; count++) {
      pushEntry({ [UP_ENTRY]: count + 1 });
    }
  }, [steps]);
  useEffect(() => {
    const onPop = () => {
      // A pop landing outside the explorer is the plain leave from Places.
      if (leaving.current || location.hash !== routeHash({ kind: "files" })) return;
      if (canGoUp(explorerState())) {
        changeExplorer(goUp);
        return;
      }
      // At Places with entries left over from jumping up by the breadcrumb.
      leaving.current = true;
      history.go(-1 - upEntries());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return () => {
    leaving.current = true;
    goHome();
  };
}

export function Explorer({ client }: { client: Client }) {
  const snapshot = useSnapshot(client);
  const state = useExplorer();
  const tab = activeTab(state);
  const [creating, setCreating] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const leave = useBackGoesUp(upSteps(state));

  const sessions = snapshot.sessions;
  useEffect(() => {
    if (sessions === null) return;
    const live = new Set(sessions.filter((s) => s.archived_at === null).map((s) => s.id));
    changeExplorer((current) => pruneSessionTabs(current, live));
  }, [sessions]);

  useEffect(() => {
    setCreating(false);
    setStartError(null);
  }, [tab.id, tab.folder]);

  const [repo, setRepo] = useState<string | null>(null);
  useEffect(() => {
    setRepo(null);
    if (tab.folder === null) return;
    let alive = true;
    repoRoot(tab.folder)
      .then((root) => {
        if (alive) setRepo(root);
      })
      .catch(() => {
        if (alive) setRepo(null);
      });
    return () => {
      alive = false;
    };
  }, [tab.folder]);

  // Where the diff scrolls once open: a folder's pending deletion, or a file view's marked line.
  const [diffFocus, setDiffFocus] = useState<DiffFocus | null>(null);

  const go = (folder: string | null) =>
    changeExplorer((current) =>
      updateTab(current, tab.id, { folder, diff: null, file: null, line: null, scroll: 0 }),
    );
  const openFile = (file: string, line: number | null = null) => {
    setDiffFocus(null);
    changeExplorer((current) => updateTab(current, tab.id, { file, line }));
  };
  const closeFile = () =>
    changeExplorer((current) => updateTab(current, tab.id, { file: null, line: null }));
  const openDiff = (root: string, focus: DiffFocus | null = null) => {
    setDiffFocus(focus);
    changeExplorer((current) => updateTab(current, tab.id, { diff: root, file: null, line: null }));
  };
  const closeDiff = () =>
    changeExplorer((current) => updateTab(current, tab.id, { diff: null, file: null, line: null }));
  const view = tab.file !== null ? "file" : tab.diff !== null ? "diff" : "folder";

  const start = async (folder: string) => {
    setStarting(true);
    setStartError(null);
    const result = await client.createSession(folder);
    setStarting(false);
    if (result.ok) navigate({ kind: "session", id: result.session.id });
    else setStartError(result.error);
  };

  const folder = tab.folder;
  const owner = tab.owner.kind === "session" ? tab.owner : null;
  const ownerSession = owner === null ? null : owner.session;
  const ownerRoot =
    owner === null
      ? null
      : (sessions?.find((session) => session.id === owner.session)?.cwd ?? owner.root);
  const moveHere = () => {
    if (ownerSession === null || folder === null) return;
    requestMove(ownerSession, folder);
    navigate({ kind: "session", id: ownerSession });
  };

  return (
    <>
      <Header
        left={<HomeButton sessions={snapshot.sessions} onClick={leave} />}
        status={snapshot.status}
        usage={snapshot.usage}
        column={<NeedsYouColumn sessions={snapshot.sessions} />}
        info={<span className="voice-heading">File explorer</span>}
      />
      <div className="shrink-0 space-y-2 border-b px-3 py-2">
        <div className={`${PANEL} flex items-center gap-2`}>
          <TabSwitcher tabs={state.tabs} active={tab} sessions={snapshot.sessions} />
          <div className="ml-auto flex shrink-0 gap-2">
            {/* Leftmost, so the buttons after it keep their places when it hides. */}
            {view === "folder" && (
              <button
                type="button"
                aria-pressed={state.showHidden}
                onClick={() =>
                  changeExplorer((current) => ({ ...current, showHidden: !current.showHidden }))
                }
                title={state.showHidden ? "Hide hidden files" : "Show hidden files"}
                className={`${TOOL} ${state.showHidden ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"}`}
              >
                <EyeIcon className="size-4" />
                <span className="text-xs max-sm:hidden">Hidden</span>
              </button>
            )}
            {owner !== null && (
              <>
                <button
                  type="button"
                  onClick={() => navigate({ kind: "session", id: owner.session })}
                  title="Open the session's discussion"
                  className={TOOL}
                >
                  <ChatIcon className="size-4 text-mode-plan" />
                  <span className="text-xs max-sm:hidden">Discussion</span>
                </button>
                <button
                  type="button"
                  onClick={() => go(ownerRoot ?? owner.root)}
                  title="Back to the session's folder"
                  className={TOOL}
                >
                  <FolderIcon className="size-4 text-mode-plan" />
                  <span className="text-xs max-sm:hidden">Project</span>
                </button>
              </>
            )}
            {(repo !== null || tab.diff !== null) && (
              <button
                type="button"
                aria-pressed={tab.diff !== null}
                onClick={() => (tab.diff !== null ? closeDiff() : repo !== null && openDiff(repo))}
                title={tab.diff !== null ? "Close the diff" : "Pending changes"}
                className={`${TOOL} ${tab.diff !== null ? "border-git-modified bg-git-modified/10" : ""}`}
              >
                <DiffIcon className="size-4 text-git-modified" />
                <span className="text-xs max-sm:hidden">Diff</span>
              </button>
            )}
          </div>
        </div>
        {view === "folder" && (
          <div className={`${PANEL} flex items-center gap-2`}>
            <div className="min-w-0 flex-1">
              <Breadcrumb folder={folder} go={go} />
            </div>
            {folder !== null && <PathActions path={folder} />}
          </div>
        )}
      </div>
      {tab.file !== null ? (
        <FileViewer
          key={`${tab.id}:${tab.file}:${tab.opened}`}
          path={tab.file}
          line={tab.line}
          backTo={tab.diff !== null ? "Diff" : "Folder"}
          close={closeFile}
          onJumped={() => changeExplorer((current) => updateTab(current, tab.id, { line: null }))}
          showInDiff={openDiff}
          attachments={tab.attachments}
          onStep={(index) => changeExplorer((current) => stepAttachment(current, index))}
        />
      ) : tab.diff !== null ? (
        <DiffView
          key={`${tab.id}:${tab.diff}`}
          keepKey={`${tab.id}:${tab.diff}`}
          root={tab.diff}
          focus={diffFocus}
          close={closeDiff}
          openFile={openFile}
          openFolder={go}
        />
      ) : (
        <>
          {folder === null ? (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <PlacesView sessions={sessions} go={go} />
            </div>
          ) : (
            <FolderView
              key={`${tab.id}:${folder}`}
              tab={{ ...tab, folder }}
              showHidden={state.showHidden}
              creating={creating}
              onCreated={() => setCreating(false)}
              go={go}
              openFile={openFile}
              openDiff={openDiff}
            />
          )}
          {folder !== null && (
            <footer className="shrink-0 border-t px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              <div className={`${PANEL} space-y-1.5`}>
                {startError !== null && (
                  <p className="text-xs voice-ui text-destructive">{startError}</p>
                )}
                {ownerRoot !== null && folder !== ownerRoot && (
                  <button
                    type="button"
                    onClick={moveHere}
                    title="Restart the session's discussion in this folder, for every later launch"
                    className={`${TOOL} w-full justify-center py-2`}
                  >
                    <ChatIcon className="size-4 text-mode-plan" />
                    <span className="truncate">Move session to {folderName(folder)}</span>
                  </button>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={creating}
                    onClick={() => setCreating(true)}
                    className={`${TOOL} shrink-0 py-2`}
                  >
                    <PlusIcon className="size-4" />
                    New folder
                  </button>
                  <button
                    type="button"
                    disabled={starting}
                    onClick={() => void start(folder)}
                    className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-[5px] bg-primary px-3 py-2 text-sm voice-ui text-primary-foreground disabled:opacity-50"
                  >
                    <ChatIcon className="size-4" />
                    <span className="truncate">
                      {starting ? "Starting..." : `Start session in ${folderName(folder)}`}
                    </span>
                  </button>
                </div>
              </div>
            </footer>
          )}
        </>
      )}
    </>
  );
}
