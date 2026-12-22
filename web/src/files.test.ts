import { describe, expect, it } from "vitest";

import {
  type ExplorerState,
  activeTab,
  canGoUp,
  closeTab,
  goUp,
  crumbs,
  initialState,
  isInside,
  joinPath,
  newFreeTab,
  openFileInLastFree,
  openFolderInLastFree,
  openSessionDiff,
  openSessionFile,
  openSessionFolder,
  openSessionFolderAt,
  openSessionTab,
  parseFileView,
  parseListing,
  parseStoredState,
  parseTaskOutput,
  pruneSessionTabs,
  selectLastFree,
  selectTab,
  stepAttachment,
  updateTab,
  upSteps,
} from "@/files";

describe("paths", () => {
  it("splits a Windows path into crumbs", () => {
    expect(crumbs("C:\\Users\\me")).toEqual([
      { label: "C:", path: "C:\\" },
      { label: "Users", path: "C:\\Users" },
      { label: "me", path: "C:\\Users\\me" },
    ]);
    expect(crumbs("D:\\")).toEqual([{ label: "D:", path: "D:\\" }]);
  });

  it("splits UNC and POSIX paths into crumbs", () => {
    expect(crumbs("\\\\nas\\share\\docs").map((crumb) => crumb.path)).toEqual([
      "\\\\nas\\share\\",
      "\\\\nas\\share\\docs",
    ]);
    expect(crumbs("/home/me").map((crumb) => crumb.path)).toEqual(["/", "/home", "/home/me"]);
  });

  it("joins with the path's own separator", () => {
    expect(joinPath("C:\\", "a")).toBe("C:\\a");
    expect(joinPath("C:\\a", "b")).toBe("C:\\a\\b");
    expect(joinPath("/", "a")).toBe("/a");
    expect(joinPath("/a", "b")).toBe("/a/b");
  });

  it("tells whether a path is inside a root", () => {
    expect(isInside("C:\\Work\\app\\src", "c:\\work\\app")).toBe(true);
    expect(isInside("C:\\work\\app", "C:\\work\\app\\")).toBe(true);
    expect(isInside("C:\\work\\apple", "C:\\work\\app")).toBe(false);
    expect(isInside("/srv/App", "/srv/app")).toBe(false);
  });
});

describe("parsers", () => {
  it("parses a listing", () => {
    const listing = parseListing(
      {
        path: "C:\\p",
        parent: "C:\\",
        entries: [
          { name: "src", kind: "dir", size: null, modified: null, hidden: false },
          { name: "a.md", kind: "file", size: 3, modified: "2026-09-29T10:00:00Z", hidden: false },
        ],
      },
      "listing",
    );
    expect(listing.entries.map((entry) => entry.size)).toEqual([null, 3]);
  });

  it("parses each file kind and names a bad one", () => {
    const base = { path: "p", size: 1, modified: null };
    expect(parseFileView({ ...base, kind: "text", text: "x", truncated: false }, "f").kind).toBe(
      "text",
    );
    expect(parseFileView({ ...base, kind: "image" }, "f").kind).toBe("image");
    expect(() => parseFileView({ ...base, kind: "video" }, "f")).toThrow(/f\.kind/);
  });

  it("parses a task's output and names a bad field", () => {
    const output = { text: "ok\n", truncated: true };
    expect(parseTaskOutput(output, "o")).toEqual(output);
    expect(() => parseTaskOutput({ text: "ok" }, "o")).toThrow(/o\.truncated/);
  });
});

describe("tabs", () => {
  const withTwoFree = (): ExplorerState => newFreeTab(initialState());

  it("keeps the last free tab open", () => {
    const state = initialState();
    expect(closeTab(state, state.active)).toBe(state);
    const two = withTwoFree();
    expect(closeTab(two, two.active).tabs).toHaveLength(1);
  });

  it("opens the free tab used last from Home, even after a session tab", () => {
    let state = withTwoFree();
    const second = state.active;
    state = openSessionTab(state, "s1", "C:\\p");
    expect(activeTab(state).owner).toEqual({ kind: "session", session: "s1", root: "C:\\p" });
    expect(activeTab(state).folder).toBe("C:\\p");
    state = selectLastFree(state);
    expect(state.active).toBe(second);
  });

  it("reuses a session's tab where it was left", () => {
    let state = openSessionTab(initialState(), "s1", "C:\\p");
    const id = state.active;
    state = updateTab(state, id, { folder: "C:\\other" });
    state = selectTab(state, state.tabs[0]?.id ?? "");
    state = openSessionTab(state, "s1", "C:\\p");
    expect(state.active).toBe(id);
    expect(activeTab(state).folder).toBe("C:\\other");
    state = openSessionTab(state, "s1", "C:\\moved");
    expect(state.active).toBe(id);
    expect(activeTab(state).owner).toEqual({ kind: "session", session: "s1", root: "C:\\moved" });
  });

  it("opens a session's folder view even when its diff was left open", () => {
    let state = openSessionDiff(initialState(), "s1", "C:\\p", "C:\\p");
    state = updateTab(state, state.active, { folder: "C:\\p\\src", file: "C:\\p\\src\\a.ts" });
    state = openSessionFolder(selectLastFree(state), "s1", "C:\\p");
    expect(activeTab(state)).toMatchObject({ folder: "C:\\p\\src", diff: null, file: null });
  });

  it("opens a file in the free tab used last, its folder behind it", () => {
    const state = openFileInLastFree(
      openSessionTab(initialState(), "s1", "C:\\p"),
      "C:\\t\\b1.output",
    );
    expect(activeTab(state)).toMatchObject({
      owner: { kind: "free" },
      folder: "C:\\t",
      file: "C:\\t\\b1.output",
    });
  });

  it("opens a file in the session's tab, its folder behind it, the diff closed", () => {
    const state = openSessionFile(
      openSessionDiff(initialState(), "s1", "C:\\p", "C:\\p"),
      "s1",
      "C:\\p",
      "C:\\t\\shot.png",
    );
    expect(state.tabs).toHaveLength(2);
    expect(activeTab(state)).toMatchObject({
      owner: { kind: "session", session: "s1", root: "C:\\p" },
      folder: "C:\\t",
      diff: null,
      file: "C:\\t\\shot.png",
    });
  });

  it("opens a file at a line, in the session's tab or the last free one", () => {
    const session = openSessionFile(initialState(), "s1", "C:\\p", "C:\\p\\a.ts", 12);
    expect(activeTab(session)).toMatchObject({ file: "C:\\p\\a.ts", line: 12 });
    const free = openFileInLastFree(initialState(), "C:\\p\\a.ts", 7);
    expect(activeTab(free)).toMatchObject({
      owner: { kind: "free" },
      file: "C:\\p\\a.ts",
      line: 7,
    });
  });

  it("counts each open of the shown file, so the viewer reloads it", () => {
    const once = openSessionFile(initialState(), "s1", "C:\\p", "C:\\p\\a.ts");
    const twice = openSessionFile(once, "s1", "C:\\p", "C:\\p\\a.ts");
    expect(activeTab(twice).opened).toBe(activeTab(once).opened + 1);
    const free = openFileInLastFree(
      openFileInLastFree(initialState(), "C:\\p\\a.ts"),
      "C:\\p\\a.ts",
    );
    expect(activeTab(free).opened).toBe(2);
  });

  it("opens a folder, any file and diff closed, in the session's tab or the last free one", () => {
    let session = openSessionFile(initialState(), "s1", "C:\\p", "C:\\p\\a.ts", 12);
    session = openSessionFolderAt(session, "s1", "C:\\p", "C:\\p\\src");
    expect(activeTab(session)).toMatchObject({
      owner: { kind: "session", session: "s1" },
      folder: "C:\\p\\src",
      diff: null,
      file: null,
      line: null,
    });
    const free = openFolderInLastFree(openSessionTab(initialState(), "s1", "C:\\p"), "C:\\t");
    expect(activeTab(free)).toMatchObject({ owner: { kind: "free" }, folder: "C:\\t", file: null });
  });

  it("drops the tabs of sessions no longer live", () => {
    let state = openSessionTab(initialState(), "s1", "C:\\a");
    state = openSessionTab(state, "s2", "C:\\b");
    state = pruneSessionTabs(state, new Set(["s2"]));
    expect(state.tabs.map((tab) => tab.owner.kind)).toEqual(["free", "session"]);
    expect(activeTab(state).owner).toMatchObject({ session: "s2" });
  });

  it("goes up from a file, then folder by folder, then to Places", () => {
    const start = initialState();
    let state = updateTab(start, start.active, { folder: "C:\\a\\b", file: "C:\\a\\b\\f.txt" });
    const steps: (string | null)[] = [];
    expect(upSteps(state)).toBe(4);
    while (canGoUp(state)) {
      state = goUp(state);
      steps.push(activeTab(state).file ?? activeTab(state).folder);
    }
    expect(steps).toEqual(["C:\\a\\b", "C:\\a", "C:\\", null]);
  });

  it("closes the file, then the diff, before leaving the folder", () => {
    const start = initialState();
    let state = updateTab(start, start.active, {
      folder: "C:\\a",
      diff: "C:\\a",
      file: "C:\\a\\f",
    });
    expect(upSteps(state)).toBe(4);
    state = goUp(state);
    expect(activeTab(state)).toMatchObject({ file: null, diff: "C:\\a", folder: "C:\\a" });
    state = goUp(state);
    expect(activeTab(state)).toMatchObject({ diff: null, folder: "C:\\a" });
  });

  it("steps through an attachment row, its folder kept", () => {
    const paths = ["C:\\t\\a.png", "C:\\u\\b.txt", "C:\\t\\c.png"];
    let state = openSessionFile(initialState(), "s1", "C:\\p", "C:\\t\\a.png", null, {
      paths,
      index: 0,
    });
    state = stepAttachment(state, 1);
    expect(activeTab(state)).toMatchObject({
      folder: "C:\\t",
      file: "C:\\u\\b.txt",
      attachments: { paths, index: 1 },
    });
    expect(stepAttachment(state, 3)).toBe(state);
  });

  it("drops the attachment row when another file opens or the file closes", () => {
    const paths = ["C:\\t\\a.png", "C:\\t\\b.png"];
    const state = openFileInLastFree(initialState(), "C:\\t\\a.png", null, { paths, index: 0 });
    const tab = activeTab(state).id;
    expect(activeTab(updateTab(state, tab, { line: null })).attachments).not.toBeNull();
    expect(activeTab(updateTab(state, tab, { file: "C:\\t\\x.ts" })).attachments).toBeNull();
    expect(activeTab(goUp(state)).attachments).toBeNull();
  });

  it("keeps a stored attachment row only while it matches the open file", () => {
    const paths = ["C:\\t\\a.png", "C:\\t\\b.png"];
    const state = openFileInLastFree(initialState(), "C:\\t\\b.png", null, { paths, index: 1 });
    expect(parseStoredState(JSON.stringify(state))).toEqual(state);
    const stale = updateTab(state, state.active, {
      file: "C:\\t\\a.png",
      attachments: { paths, index: 1 },
    });
    expect(activeTab(parseStoredState(JSON.stringify(stale))).attachments).toBeNull();
  });

  it("round-trips through storage and recovers from garbage", () => {
    const state = openSessionTab(updateTab(withTwoFree(), "x", {}), "s1", "/p");
    expect(parseStoredState(JSON.stringify(state))).toEqual(state);
    expect(parseStoredState("{").tabs).toHaveLength(1);
    expect(parseStoredState(JSON.stringify({ tabs: [] })).tabs).toHaveLength(1);
  });
});
