import { ackError } from "@/cold";
import {
  type Beginning,
  type Loaded,
  OPEN_EXCHANGES,
  PAGE_EXCHANGES,
  type Request,
  appendEvents,
  dropRequest,
  fold,
  nextRequest,
  openWindow,
  prependPage,
  requested,
  trimEarlier,
  wholeHistory,
} from "@/history";
import { type TranscriptState, applyEvents, emptyTranscript } from "@/transcript";
import {
  type ClientMessage,
  type Command,
  type ServerMessage,
  type SessionView,
  type SharedCatalog,
  type UsageSnapshot,
  type WireEvent,
  parseErrorBody,
  parseRecentCommands,
  parseServerMessage,
  parseSessionList,
  parseSessionView,
  parseSharedCatalog,
  parseUsageSnapshot,
} from "@/wire";

export type ConnectionStatus = "connecting" | "open" | "closed";

export interface Snapshot {
  status: ConnectionStatus;
  sessions: readonly SessionView[] | null;
  sessionsError: string | null;
  usage: UsageSnapshot | null;
  usageError: string | null;
  /** Null until loaded; a failed load keeps the previous one. */
  catalog: SharedCatalog | null;
  /** Command names the user ran lately, newest first; empty until loaded. */
  recentCommands: readonly string[];
  transcripts: ReadonlyMap<string, TranscriptState>;
  /** How much of each transcript's history is loaded. */
  histories: ReadonlyMap<string, HistoryStatus>;
  /** Per session, the agent opened with `openAgent`, folded from its whole history; absent until it arrives. */
  agentTranscripts: ReadonlyMap<string, AgentTranscript>;
  /** Last `error` the server reported for a session. */
  sessionErrors: ReadonlyMap<string, string>;
}

export interface HistoryStatus {
  beginning: Beginning;
  request: Request;
}

export interface AgentTranscript {
  /** The Agent call running the subagent. */
  agent: string;
  /** Its discussion is `scopes.get(agent)`. */
  state: TranscriptState;
}

export type CreateResult = { ok: true; session: SessionView } | { ok: false; error: string };

const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 15_000;
/** A socket that sat through a longer hide may be dead without knowing it. */
const STALE_AFTER_HIDDEN_MS = 15_000;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function socketUrl(): string {
  const url = new URL("api/ws", location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.hash = "";
  return url.toString();
}

/** Runs `task` once at a time; calls made meanwhile fold into one more run after it. */
function coalesced(task: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return async () => {
    if (running !== null) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await task();
      } while (again);
    })();
    try {
      await running;
    } finally {
      running = null;
    }
  };
}

interface PendingAck {
  resolve: () => void;
  reject: (err: Error) => void;
}

/**
 * The one websocket to the server, the session list, and the transcripts of the
 * sessions this client has opened. Snapshots are immutable; `subscribe` follows
 * the `useSyncExternalStore` contract.
 */
export class Client {
  private snapshot: Snapshot = {
    status: "closed",
    sessions: null,
    sessionsError: null,
    usage: null,
    usageError: null,
    catalog: null,
    recentCommands: [],
    transcripts: new Map(),
    histories: new Map(),
    agentTranscripts: new Map(),
    sessionErrors: new Map(),
  };
  private listeners = new Set<() => void>();
  private socket: WebSocket | null = null;
  private started = false;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenAt: number | null = null;
  /** Sessions to (re)subscribe on every open. */
  private subscribed = new Set<string>();
  /** Highest seq received per session, applied or still queued. */
  private received = new Map<string, number>();
  private queued = new Map<string, WireEvent[]>();
  /**
   * Sessions subscribed and not yet `synced`: what they receive is applied at
   * once on `synced`, so the view lands on its end instead of growing page by page.
   */
  private held = new Set<string>();
  /** Held sessions whose transcript a `window` replaces on `synced`. */
  private reopened = new Set<string>();
  /** The events behind each transcript, refolded when an earlier page arrives. */
  private loaded = new Map<string, Loaded>();
  /** Per session, the agent whose history is asked for again on every open. */
  private openAgents = new Map<string, string>();
  private frame: number | null = null;
  private acks = new Map<string, PendingAck>();
  private nextId = 0;
  /** Sent again on every open. */
  private presence: { session: string | null; active: boolean } = { session: null, active: false };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): Snapshot => this.snapshot;

  start(): void {
    if (this.started) return;
    this.started = true;
    const wake = (): void => this.wake();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.hiddenAt = Date.now();
      else wake();
    });
    window.addEventListener("pagehide", () => {
      this.hiddenAt = Date.now();
    });
    window.addEventListener("pageshow", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    this.connect();
    void this.refreshSessions();
    void this.refreshUsage();
    void this.refreshCatalog();
  }

  openSession(id: string): void {
    this.subscribed.add(id);
    this.send(this.subscription(id));
  }

  /** Tells the server which discussion is on screen and whether the user is there. */
  setPresence(session: string | null, active: boolean): void {
    if (this.presence.session === session && this.presence.active === active) return;
    this.presence = { session, active };
    this.send({ type: "presence", ...this.presence });
  }

  closeSession(id: string): void {
    this.subscribed.delete(id);
    this.send({ type: "unsubscribe", session: id });
  }

  /** Asks for the exchanges before the loaded ones, unless a request is in flight or none precede. */
  loadEarlier(id: string): void {
    const loaded = this.loaded.get(id);
    if (loaded === undefined || this.held.has(id)) return;
    const before = nextRequest(loaded);
    const socket = this.socket;
    if (before === null || socket === null || socket.readyState !== WebSocket.OPEN) return;
    this.setLoaded(id, requested(loaded));
    this.send({ type: "history", session: id, before_seq: before, exchanges: PAGE_EXCHANGES });
    this.update({});
  }

  /** Asks for the whole history of agent `agent`'s discussion, then follows it live until `closeAgent`. */
  openAgent(id: string, agent: string): void {
    this.openAgents.set(id, agent);
    if (this.snapshot.agentTranscripts.get(id)?.agent !== agent) this.dropAgentTranscript(id);
    this.send({ type: "agent_history", session: id, agent });
  }

  closeAgent(id: string, agent: string): void {
    if (this.openAgents.get(id) !== agent) return;
    this.openAgents.delete(id);
    this.dropAgentTranscript(id);
  }

  private dropAgentTranscript(id: string): void {
    if (!this.snapshot.agentTranscripts.has(id)) return;
    const agentTranscripts = new Map(this.snapshot.agentTranscripts);
    agentTranscripts.delete(id);
    this.update({ agentTranscripts });
  }

  /** Drops the earliest exchanges of a long discussion, to keep the page light. */
  trimEarlier(id: string): void {
    const loaded = this.loaded.get(id);
    if (loaded === undefined || this.held.has(id)) return;
    const next = trimEarlier(loaded);
    if (next === loaded) return;
    this.setLoaded(id, next);
    const transcripts = new Map(this.snapshot.transcripts);
    transcripts.set(id, fold(next));
    this.update({ transcripts });
  }

  /**
   * A session without a transcript yet starts over on its last exchanges; one
   * with a transcript asks for what came after it, which the server swaps for
   * its last exchanges when more came. Held until `synced` either way.
   */
  private subscription(id: string): ClientMessage {
    this.held.add(id);
    this.reopened.delete(id);
    const after = this.received.get(id);
    if (this.snapshot.transcripts.has(id) && after !== undefined) {
      return { type: "subscribe", session: id, after_seq: after, exchanges: OPEN_EXCHANGES };
    }
    this.received.delete(id);
    this.queued.delete(id);
    this.loaded.delete(id);
    return { type: "subscribe", session: id, after_seq: 0, exchanges: OPEN_EXCHANGES };
  }

  /** Records `loaded` and publishes its status in the next snapshot update. */
  private setLoaded(id: string, loaded: Loaded): void {
    this.loaded.set(id, loaded);
    const current = this.snapshot.histories.get(id);
    if (current?.beginning === loaded.beginning && current.request === loaded.request) return;
    const histories = new Map(this.snapshot.histories);
    histories.set(id, { beginning: loaded.beginning, request: loaded.request });
    this.snapshot = { ...this.snapshot, histories };
  }

  /** Resolves on a positive ack; rejects with the server's error or a lost connection. */
  newClientId(): string {
    this.nextId += 1;
    return `${Date.now().toString(36)}-${this.nextId}`;
  }

  command(message: Command): Promise<void> {
    const socket = this.socket;
    if (socket === null || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Not connected to the server"));
    }
    return new Promise<void>((resolve, reject) => {
      this.acks.set(message.client_id, { resolve, reject });
      socket.send(JSON.stringify(message));
    });
  }

  readonly refreshSessions = coalesced(async () => {
    try {
      const response = await fetch("api/sessions");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const sessions = parseSessionList(await response.json(), "sessions");
      this.update({ sessions, sessionsError: null });
    } catch (err) {
      this.update({ sessionsError: `Cannot load sessions: ${errorMessage(err)}` });
    }
  });

  readonly refreshUsage = coalesced(async () => {
    try {
      const response = await fetch("api/usage");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const usage = parseUsageSnapshot(await response.json(), "usage");
      this.update({ usage, usageError: null });
    } catch (err) {
      this.update({ usageError: `Cannot load usage: ${errorMessage(err)}` });
    }
  });

  readonly refreshCatalog = coalesced(async () => {
    try {
      const response = await fetch("api/catalog");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.update({ catalog: parseSharedCatalog(await response.json(), "catalog") });
    } catch (err) {
      console.error(`Cannot load the catalog: ${errorMessage(err)}`);
    }
  });

  readonly refreshRecentCommands = coalesced(async () => {
    try {
      const response = await fetch("api/commands/recent");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.update({
        recentCommands: parseRecentCommands(await response.json(), "recent commands"),
      });
    } catch (err) {
      console.error(`Cannot load the recent commands: ${errorMessage(err)}`);
    }
  });

  /** Sessions this client created whose composer has not taken the focus yet. */
  private readonly created = new Set<string>();

  /** True once for a session this client created: its composer takes the focus. */
  takeCreated(id: string): boolean {
    return this.created.delete(id);
  }

  createSession(cwd: string): Promise<CreateResult> {
    return this.create("api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd }),
    });
  }

  /** Starts a session in a new scratch folder. */
  createScratch(): Promise<CreateResult> {
    return this.create("api/sessions/scratch", { method: "POST" });
  }

  private async create(url: string, init: RequestInit): Promise<CreateResult> {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (err) {
      return { ok: false, error: `Request failed: ${errorMessage(err)}` };
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      const error = parseErrorBody(body);
      if (error === "bad_cwd") {
        return { ok: false, error: "Not an existing folder given by its absolute path." };
      }
      return { ok: false, error: error ?? `HTTP ${response.status}` };
    }
    try {
      const session = parseSessionView(body, "created session");
      this.created.add(session.id);
      void this.refreshSessions();
      return { ok: true, session };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  }

  private update(patch: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private send(message: ClientMessage): void {
    const socket = this.socket;
    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  private connect(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.socket !== null) return;
    const socket = new WebSocket(socketUrl());
    this.socket = socket;
    this.update({ status: "connecting" });
    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;
      this.attempt = 0;
      this.update({ status: "open" });
      for (const id of this.subscribed) this.send(this.subscription(id));
      for (const [id, agent] of this.openAgents) {
        this.send({ type: "agent_history", session: id, agent });
      }
      this.send({ type: "presence", ...this.presence });
      void this.refreshSessions();
      void this.refreshUsage();
      void this.refreshCatalog();
    });
    socket.addEventListener("message", (message) => {
      if (this.socket !== socket || typeof message.data !== "string") return;
      let parsed: ServerMessage;
      try {
        parsed = parseServerMessage(JSON.parse(message.data), "server message");
      } catch (err) {
        console.error(err);
        return;
      }
      this.onMessage(parsed);
    });
    socket.addEventListener("close", () => this.onClose(socket));
  }

  private onClose(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    const lost = [...this.acks.values()];
    this.acks.clear();
    for (const ack of lost) {
      ack.reject(new Error("Connection lost before the server confirmed; check the transcript"));
    }
    for (const [id, loaded] of this.loaded) this.setLoaded(id, dropRequest(loaded));
    this.update({ status: "closed" });
    const delay = Math.min(RETRY_BASE_MS * 2 ** this.attempt, RETRY_MAX_MS);
    this.attempt += 1;
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  /** Idempotent: several wake signals for one resume cost nothing extra. */
  private wake(): void {
    if (document.visibilityState !== "visible") return;
    const hiddenFor = this.hiddenAt === null ? 0 : Date.now() - this.hiddenAt;
    this.hiddenAt = null;
    const socket = this.socket;
    if (socket === null) {
      this.connect();
    } else if (hiddenFor > STALE_AFTER_HIDDEN_MS && socket.readyState === WebSocket.OPEN) {
      socket.close();
      this.onClose(socket);
      this.connect();
    }
    this.flush();
  }

  private onMessage(message: ServerMessage): void {
    switch (message.type) {
      case "event": {
        const event = message.event;
        const last = this.received.get(event.session) ?? 0;
        if (event.seq <= last) return;
        this.received.set(event.session, event.seq);
        const queue = this.queued.get(event.session);
        if (queue === undefined) this.queued.set(event.session, [event]);
        else queue.push(event);
        if (!this.held.has(event.session)) this.scheduleFlush();
        return;
      }
      case "synced":
        if (this.held.delete(message.session)) this.flush(message.session);
        return;
      case "window": {
        // A fresh stream: anything left from an earlier subscription goes, the
        // transcript shown included once `synced` brings its replacement.
        this.received.delete(message.session);
        this.queued.delete(message.session);
        this.held.add(message.session);
        if (this.snapshot.transcripts.has(message.session)) this.reopened.add(message.session);
        this.setLoaded(message.session, openWindow(message.first_seq, message.start_reached));
        // The events the window skips may hold some of the open agent's.
        const agent = this.openAgents.get(message.session);
        if (agent !== undefined)
          this.send({ type: "agent_history", session: message.session, agent });
        return;
      }
      case "page": {
        const loaded = this.loaded.get(message.session);
        if (loaded === undefined) return;
        const next = prependPage(loaded, {
          firstSeq: message.first_seq,
          startReached: message.start_reached,
          events: message.events,
        });
        this.setLoaded(message.session, next);
        const transcripts = new Map(this.snapshot.transcripts);
        if (next.firstSeq !== loaded.firstSeq) transcripts.set(message.session, fold(next));
        this.update({ transcripts });
        return;
      }
      case "agent_page": {
        if (this.openAgents.get(message.session) !== message.agent) return;
        // Then the events applied to the main transcript but not stored yet when the page was read.
        const last = message.events.at(-1)?.seq ?? 0;
        const applied = (this.loaded.get(message.session)?.events ?? []).filter(
          (event) => event.seq > last,
        );
        const agentTranscripts = new Map(this.snapshot.agentTranscripts);
        agentTranscripts.set(message.session, {
          agent: message.agent,
          state: applyEvents(emptyTranscript, [...message.events, ...applied]),
        });
        this.update({ agentTranscripts });
        return;
      }
      case "ack": {
        const ack = this.acks.get(message.client_id);
        if (ack === undefined) return;
        this.acks.delete(message.client_id);
        if (message.ok) ack.resolve();
        else ack.reject(ackError(message.error));
        return;
      }
      case "sessions_changed":
        void this.refreshSessions();
        return;
      case "usage_changed":
        void this.refreshUsage();
        return;
      case "catalog_changed":
        void this.refreshCatalog();
        return;
      case "error": {
        console.error("server error", message.message);
        if (message.session !== null) {
          const sessionErrors = new Map(this.snapshot.sessionErrors);
          sessionErrors.set(message.session, message.message);
          this.update({ sessionErrors });
        }
        return;
      }
    }
  }

  private scheduleFlush(): void {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.flush();
    });
  }

  /** Applies the queued events of sessions not held; `synced` also creates its transcript. */
  private flush(synced?: string): void {
    const ready = [...this.queued].filter(([session]) => !this.held.has(session));
    const reopened = [...this.reopened].filter((session) => !this.held.has(session));
    const created =
      synced !== undefined && (!this.snapshot.transcripts.has(synced) || reopened.includes(synced));
    if (ready.length === 0 && !created) return;
    const transcripts = new Map(this.snapshot.transcripts);
    const agentTranscripts = new Map(this.snapshot.agentTranscripts);
    for (const session of reopened) {
      this.reopened.delete(session);
      transcripts.delete(session);
    }
    for (const [session, events] of ready) {
      const loaded = this.loaded.get(session) ?? wholeHistory;
      const base = transcripts.get(session) ?? { ...emptyTranscript, firstSeq: loaded.firstSeq };
      transcripts.set(session, applyEvents(base, events));
      this.setLoaded(session, appendEvents(loaded, events));
      this.queued.delete(session);
      const agent = agentTranscripts.get(session);
      if (agent !== undefined) {
        agentTranscripts.set(session, { ...agent, state: applyEvents(agent.state, events) });
      }
    }
    if (created && !transcripts.has(synced)) {
      const loaded = this.loaded.get(synced) ?? wholeHistory;
      transcripts.set(synced, { ...emptyTranscript, firstSeq: loaded.firstSeq });
      this.setLoaded(synced, loaded);
    }
    this.update({ transcripts, agentTranscripts });
  }
}

let instance: Client | null = null;

export function getClient(): Client {
  if (instance === null) instance = new Client();
  return instance;
}
