import { describe, expect, it } from "vitest";
import { WorkspaceSessionNavigation } from "../src/workspace-session-navigation.js";

function source<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: T) {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("WorkspaceSessionNavigation", () => {
  it("restores the last used Session only when it remains a member and is not archived", async () => {
    const workspaces = source({
      phase: "ready",
      items: [
        { workspaceId: "wa", path: "C:\\work\\a", sessionIds: ["a1", "a2"] },
        { workspaceId: "wb", path: "C:\\work\\b", sessionIds: ["b1"] },
      ],
      archivedSessionIds: [],
    });
    const sessions = source({ phase: "ready" as const, byId: { a1: {}, a2: {}, b1: {} } });
    const current = source({ key: "a1" });
    const storage = new Map<string, string>([
      ["skill-studio.ca-mode.workspace-session.v1", JSON.stringify({ wa: "a2" })],
    ]);
    const opened: string[] = [];
    const connected: string[] = [];
    const navigation = new WorkspaceSessionNavigation({
      workspaces: {
        list: workspaces,
        create: async (input) => ({ workspaceId: "created", path: input.path, sessionIds: [] }),
      },
      sessions: { list: sessions },
      uiWorkspace: {
        openSession: (id) => {
          opened.push(id);
          current.set({ key: id });
        },
        openWorkspace: async (id) => {
          connected.push(id);
        },
      },
      getCurrentSessionId: () => {
        const value = current.getSnapshot() as { key?: string };
        return value.key ?? null;
      },
      currentSelection: current,
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => {
          storage.set(key, value);
        },
        removeItem: (key) => {
          storage.delete(key);
        },
      },
      platform: "win32",
    });
    const stop = navigation.start();
    navigation.setTargetPath("c:/WORK/A/");
    await tick();
    expect(opened).toEqual(["a2"]);
    expect(connected).toEqual([]);
    expect(
      JSON.parse(storage.get("skill-studio.ca-mode.workspace-session.v1") ?? "{}"),
    ).toMatchObject({ wa: "a2" });
    stop();
  });

  it("waits for the Session catalog before validating a remembered Session", async () => {
    const workspaces = source({
      phase: "ready",
      items: [{ workspaceId: "wa", path: "/work/a", sessionIds: ["a1", "a2"] }],
      archivedSessionIds: [],
    });
    const sessions = source<{
      phase: "pending" | "ready";
      byId: Record<string, unknown>;
    }>({
      phase: "pending",
      byId: { a1: {}, a2: {} },
    });
    const current = source({ key: "outside" });
    const storage = new Map<string, string>([
      ["skill-studio.ca-mode.workspace-session.v1", JSON.stringify({ wa: "a2" })],
    ]);
    const opened: string[] = [];
    const navigation = new WorkspaceSessionNavigation({
      workspaces: {
        list: workspaces,
        create: async (input) => ({ workspaceId: "created", path: input.path, sessionIds: [] }),
      },
      sessions: { list: sessions },
      uiWorkspace: {
        openSession: (id) => opened.push(id),
        openWorkspace: async () => {},
      },
      getCurrentSessionId: () => current.getSnapshot().key,
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => {
          storage.set(key, value);
        },
        removeItem: (key) => {
          storage.delete(key);
        },
      },
      platform: "linux",
    });
    const stop = navigation.start();
    const target = navigation.setTargetPath("/work/a");
    await tick();
    expect(opened).toEqual([]);
    sessions.set({ phase: "ready", byId: { a1: {}, a2: {} } });
    await target;
    expect(opened).toEqual(["a2"]);
    stop();
  });

  it("uses DSH native Workspace opening when no remembered Session is valid", async () => {
    const workspaces = source({
      phase: "ready",
      items: [{ workspaceId: "wb", path: "/work/b", sessionIds: ["b1"] }],
      archivedSessionIds: ["b1"],
    });
    const sessions = source({ phase: "ready" as const, byId: { b1: {} } });
    const current = source({ key: "outside" });
    const opened: string[] = [];
    const connected: string[] = [];
    const navigation = new WorkspaceSessionNavigation({
      workspaces: {
        list: workspaces,
        create: async (input) => ({ workspaceId: "created", path: input.path, sessionIds: [] }),
      },
      sessions: { list: sessions },
      uiWorkspace: {
        openSession: (id) => opened.push(id),
        openWorkspace: async (id) => {
          connected.push(id);
        },
      },
      getCurrentSessionId: () => (current.getSnapshot() as { key?: string }).key ?? null,
      currentSelection: current,
      storage: {
        getItem: () => JSON.stringify({ wb: "b1" }),
        setItem: () => {},
        removeItem: () => {},
      },
      platform: "linux",
    });
    const stop = navigation.start();
    navigation.setTargetPath("/work/b");
    await tick();
    expect(opened).toEqual([]);
    expect(connected).toEqual(["wb"]);
    stop();
  });

  it("waits for DSH native Workspace opening before resolving target navigation", async () => {
    const workspaces = source({
      phase: "ready",
      items: [{ workspaceId: "wc", path: "/work/c", sessionIds: [] }],
      archivedSessionIds: [],
    });
    const sessions = source({ phase: "ready" as const, byId: {} });
    let finishOpen!: () => void;
    const opened = new Promise<void>((resolve) => {
      finishOpen = resolve;
    });
    let settled = false;
    const navigation = new WorkspaceSessionNavigation({
      workspaces: {
        list: workspaces,
        create: async (input) => ({ workspaceId: "created", path: input.path, sessionIds: [] }),
      },
      sessions: { list: sessions },
      uiWorkspace: {
        openSession: () => {},
        openWorkspace: async () => {
          await opened;
        },
      },
      getCurrentSessionId: () => null,
      platform: "linux",
    });
    const stop = navigation.start();
    const target = navigation.setTargetPath("/work/c").then(() => {
      settled = true;
    });
    await tick();
    expect(settled).toBe(false);
    finishOpen();
    await target;
    expect(settled).toBe(true);
    stop();
  });

  it("supersedes a pending Workspace open when VS Code switches again", async () => {
    const workspaces = source({
      phase: "ready",
      items: [
        { workspaceId: "wc", path: "/work/c", sessionIds: [] },
        { workspaceId: "wd", path: "/work/d", sessionIds: [] },
      ],
      archivedSessionIds: [],
    });
    const sessions = source({ phase: "ready" as const, byId: {} });
    const calls: string[] = [];
    let finishFirst!: () => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    const firstOpen = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    const navigation = new WorkspaceSessionNavigation({
      workspaces: {
        list: workspaces,
        create: async (input) => ({ workspaceId: "created", path: input.path, sessionIds: [] }),
      },
      sessions: { list: sessions },
      uiWorkspace: {
        openSession: () => {},
        openWorkspace: async (workspaceId) => {
          calls.push(workspaceId);
          if (workspaceId === "wc") {
            markFirstStarted();
            await firstOpen;
          }
        },
      },
      getCurrentSessionId: () => null,
      platform: "linux",
    });
    const stop = navigation.start();
    const first = navigation.setTargetPath("/work/c");
    await firstStarted;
    const second = navigation.setTargetPath("/work/d");
    await second;
    expect(calls).toEqual(["wc", "wd"]);
    finishFirst();
    await first;
    stop();
  });

  it("remembers a manually selected Session under its owning Workspace", async () => {
    const workspaces = source({
      phase: "ready",
      items: [{ workspaceId: "wa", path: "/work/a", sessionIds: ["a1", "a2"] }],
      archivedSessionIds: [],
    });
    const sessions = source({ phase: "ready" as const, byId: { a1: {}, a2: {} } });
    const current = source({ key: "a1" });
    const storage = new Map<string, string>();
    const navigation = new WorkspaceSessionNavigation({
      workspaces: {
        list: workspaces,
        create: async (input) => ({ workspaceId: "created", path: input.path, sessionIds: [] }),
      },
      sessions: { list: sessions },
      uiWorkspace: { openSession: () => {}, openWorkspace: async () => {} },
      getCurrentSessionId: () => (current.getSnapshot() as { key?: string }).key ?? null,
      currentSelection: current,
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => {
          storage.set(key, value);
        },
        removeItem: (key) => {
          storage.delete(key);
        },
      },
      platform: "linux",
    });
    const stop = navigation.start();
    await navigation.setTargetPath("/work/a");
    current.set({ key: "a2" });
    expect(JSON.parse(storage.get("skill-studio.ca-mode.workspace-session.v1") ?? "{}")).toEqual({
      wa: "a2",
    });
    stop();
  });
});
