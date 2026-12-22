import { type TranscriptState, applyEvents, emptyTranscript } from "@/transcript";
import { type WireEvent, parseCliLine } from "@/wire";

/** Exchanges asked for on opening a discussion. */
export const OPEN_EXCHANGES = 3;

/** Exchanges asked for per page of earlier history. */
export const PAGE_EXCHANGES = 5;

/** Whether the discussion's first event is loaded. */
export type Beginning = "loaded" | "not_loaded";

/** Whether a `history` request awaits its `page`. */
export type Request = "idle" | "in_flight";

/** The part of a discussion's history a client holds. */
export interface Loaded {
  /** Every event received, the preludes included, in seq order. */
  events: readonly WireEvent[];
  /** Seq of the first event shown; 0 when the whole history was sent. */
  firstSeq: number;
  beginning: Beginning;
  request: Request;
}

/** A subscribe that sent the whole history. */
export const wholeHistory: Loaded = {
  events: [],
  firstSeq: 0,
  beginning: "loaded",
  request: "idle",
};

export function beginning(startReached: boolean): Beginning {
  return startReached ? "loaded" : "not_loaded";
}

/** Opened by a `window` message: its events are still to come. */
export function openWindow(firstSeq: number, startReached: boolean): Loaded {
  return { events: [], firstSeq, beginning: beginning(startReached), request: "idle" };
}

/** Events received after the ones held, in seq order. */
export function appendEvents(loaded: Loaded, events: readonly WireEvent[]): Loaded {
  const last = loaded.events.at(-1)?.seq ?? 0;
  const fresh = events.filter((event) => event.seq > last);
  return fresh.length === 0 ? loaded : { ...loaded, events: [...loaded.events, ...fresh] };
}

/** The `before_seq` of the next `history` request; null while one is in flight or nothing precedes. */
export function nextRequest(loaded: Loaded): number | null {
  if (loaded.request === "in_flight" || loaded.beginning === "loaded") return null;
  return loaded.firstSeq;
}

export function requested(loaded: Loaded): Loaded {
  return { ...loaded, request: "in_flight" };
}

/** A lost connection drops the answer to any request in flight. */
export function dropRequest(loaded: Loaded): Loaded {
  return loaded.request === "idle" ? loaded : { ...loaded, request: "idle" };
}

export interface Page {
  firstSeq: number;
  startReached: boolean;
  /** Its prelude, then its events from `firstSeq` on. */
  events: readonly WireEvent[];
}

/** Puts a page before the events held; a page not reaching further back only ends the request. */
export function prependPage(loaded: Loaded, page: Page): Loaded {
  if (page.firstSeq >= loaded.firstSeq) return dropRequest(loaded);
  const bySeq = new Map<number, WireEvent>();
  for (const event of [...page.events, ...loaded.events]) bySeq.set(event.seq, event);
  return {
    events: [...bySeq.values()].sort((left, right) => left.seq - right.seq),
    firstSeq: page.firstSeq,
    beginning: beginning(page.startReached),
    request: "idle",
  };
}

/** Exchanges a trim keeps. */
export const KEPT_EXCHANGES = 20;

/** Exchanges shown past which the earliest are dropped, down to `KEPT_EXCHANGES`. */
export const HELD_EXCHANGES = 2 * KEPT_EXCHANGES;

/** The host events a prelude holds the latest of. */
const LATEST = new Set(["started", "permission_mode", "catalog", "restarted"]);

function hostEvent(event: WireEvent): string | null {
  return event.kind === "host" ? event.payload.event : null;
}

/**
 * The prelude of what follows `events`, as the server makes it: the latest of
 * each `LATEST` event, and the asks still pending with their request lines.
 */
function preludeOf(events: readonly WireEvent[]): WireEvent[] {
  const latest = new Map<string, WireEvent>();
  const requests = new Map<string, WireEvent>();
  const asks = new Map<string, WireEvent[]>();
  for (const event of events) {
    if (event.kind === "line") {
      const line = parseCliLine(event.payload);
      if (line.type === "can_use_tool") requests.set(line.requestId, event);
      continue;
    }
    const host = event.payload;
    if (LATEST.has(host.event)) latest.set(host.event, event);
    if (host.event === "ask_queued") {
      const request = requests.get(host.request_id);
      asks.set(host.request_id, request === undefined ? [event] : [request, event]);
    } else if (host.event === "ask_resolved") {
      asks.delete(host.request_id);
    } else if (host.event === "started" || host.event === "child_exited") {
      asks.clear();
    }
  }
  return [...latest.values(), ...[...asks.values()].flat()].sort(
    (left, right) => left.seq - right.seq,
  );
}

/**
 * Drops the exchanges before the last `kept` once more than `held` are shown,
 * keeping the prelude of the rest; scrolling up asks for them again.
 */
export function trimEarlier(loaded: Loaded, held = HELD_EXCHANGES, kept = KEPT_EXCHANGES): Loaded {
  if (loaded.request === "in_flight") return loaded;
  const starts = loaded.events.filter(
    (event) => event.seq >= loaded.firstSeq && hostEvent(event) === "user_sent",
  );
  const cut = starts.at(-kept)?.seq;
  if (starts.length <= held || cut === undefined) return loaded;
  return {
    events: [
      ...preludeOf(loaded.events.filter((event) => event.seq < cut)),
      ...loaded.events.filter((event) => event.seq >= cut),
    ],
    firstSeq: cut,
    beginning: "not_loaded",
    request: "idle",
  };
}

/** The transcript of the events held. */
export function fold(loaded: Loaded): TranscriptState {
  return applyEvents({ ...emptyTranscript, firstSeq: loaded.firstSeq }, loaded.events);
}
