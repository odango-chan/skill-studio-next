import Module from "node:module";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaModeClientContext } from "../src/client.js";

interface GlobalScope {
  window?: unknown;
}

interface RegistrationRecord {
  readonly key: string;
  readonly id: string;
  readonly options: Record<string, unknown>;
  readonly component: unknown;
}

interface InjectController {
  readonly key: string;
  readonly callback: () => () => void;
  activeDisposer: (() => void) | undefined;
  stopped: boolean;
}

interface FakeSlotsService {
  readonly registrations: Map<string, RegistrationRecord>;
  readonly controllers: InjectController[];
  register(options: Record<string, unknown>, component: unknown): () => void;
  inject(key: string, callback: () => () => void): () => void;
  collapse(key: string): void;
  declare(key: string): void;
}

interface FakeLocaleService {
  readonly activeNamespaces: Map<string, unknown>;
  getLocale(): { readonly active: string };
  setLocale(id: string): void;
  register(
    namespace: string,
    dictionaries: Readonly<Record<string, Readonly<Record<string, string>>>>,
  ): () => void;
}

interface FakeServices {
  readonly slots: FakeSlotsService;
  readonly locale: FakeLocaleService;
}

interface FakeContext {
  readonly context: CaModeClientContext;
  labels(): string[];
  dispose(): void;
}

const createElement = vi.fn((..._args: unknown[]) => ({ type: "element" }));
const reactStub = {
  createElement,
  useSyncExternalStore: <T>(
    _subscribe: (listener: () => void) => () => void,
    getSnapshot: () => T,
  ): T => getSnapshot(),
};

const globalScope = globalThis as unknown as GlobalScope;
const moduleLoader = Module as unknown as {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
};
const originalLoad = moduleLoader._load;
moduleLoader._load = function load(request, parent, isMain) {
  if (request === "react") return reactStub;
  return originalLoad.call(this, request, parent, isMain);
};

const { default: plugin } = await import("../src/client.js");

function createSlotsService(): FakeSlotsService {
  const declared = new Set([
    "conversation.input.placeholder",
    "conversation.input.dock",
    "main.conversation",
  ]);
  const registrations = new Map<string, RegistrationRecord>();
  const controllers: InjectController[] = [];

  return {
    registrations,
    controllers,
    register(options, component) {
      const key = String(options.name);
      const id = typeof options.id === "string" ? options.id : key;
      const cell = `${key}:${id}`;
      if (registrations.has(cell)) {
        throw new Error(`duplicate slot registration: ${cell}`);
      }
      const record: RegistrationRecord = { key, id, options, component };
      registrations.set(cell, record);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        if (registrations.get(cell) === record) registrations.delete(cell);
      };
    },
    inject(key, callback) {
      const controller: InjectController = {
        key,
        callback,
        activeDisposer: undefined,
        stopped: false,
      };
      controllers.push(controller);
      if (declared.has(key)) controller.activeDisposer = callback();
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        controller.stopped = true;
        const active = controller.activeDisposer;
        controller.activeDisposer = undefined;
        active?.();
      };
    },
    collapse(key) {
      declared.delete(key);
      for (const controller of controllers) {
        if (controller.stopped || controller.key !== key) continue;
        const active = controller.activeDisposer;
        controller.activeDisposer = undefined;
        active?.();
      }
    },
    declare(key) {
      declared.add(key);
      for (const controller of controllers) {
        if (controller.stopped || controller.key !== key) continue;
        if (controller.activeDisposer === undefined) {
          controller.activeDisposer = controller.callback();
        }
      }
    },
  };
}

function createLocaleService(): FakeLocaleService {
  const activeNamespaces = new Map<string, unknown>();
  return {
    activeNamespaces,
    getLocale: () => ({ active: "en" }),
    setLocale: () => {},
    register(namespace, dictionaries) {
      if (activeNamespaces.has(namespace)) {
        throw new Error(`locale namespace already registered: ${namespace}`);
      }
      activeNamespaces.set(namespace, dictionaries);
      return () => {
        activeNamespaces.delete(namespace);
      };
    },
  };
}

function createServices(): FakeServices {
  return { slots: createSlotsService(), locale: createLocaleService() };
}

function createContext(
  services: FakeServices,
  sessions?: CaModeClientContext["sessions"],
): FakeContext {
  const effects: Array<{ readonly label: string; readonly dispose: () => void }> = [];
  const context: CaModeClientContext = {
    sessions,
    slots: services.slots,
    locale: services.locale,
    effect(fn, label) {
      const dispose = fn();
      if (typeof dispose === "function") effects.push({ label, dispose });
    },
  };
  return {
    context,
    labels: () => effects.map((effect) => effect.label),
    dispose() {
      for (const effect of effects.splice(0).reverse()) effect.dispose();
    },
  };
}

function registrationIds(services: FakeServices): string[] {
  return [...services.slots.registrations.values()].map((record) => `${record.key}:${record.id}`);
}

beforeEach(() => {
  globalScope.window = {
    location: { pathname: "/" },
    fetch: async () => ({ ok: false, status: 404, json: async () => null }),
  };
});

afterEach(() => {
  delete globalScope.window;
});

afterAll(() => {
  moduleLoader._load = originalLoad;
});

describe("CA Mode client slot lifecycle", () => {
  it("registers both home slots in one activation and removes them on dispose", () => {
    const services = createServices();
    const ctx = createContext(services);

    plugin.apply(ctx.context);

    expect(registrationIds(services).sort()).toEqual([
      "conversation.input.dock:skill-studio-ca-mode-home",
      "conversation.input.placeholder:skill-studio-ca-mode-guide",
    ]);
    expect(services.slots.controllers).toHaveLength(3);
    expect(services.locale.activeNamespaces.size).toBe(1);
    expect(ctx.labels()).toEqual([
      "ca-mode: locale dictionary",
      "ca-mode: conversation guide slot",
      "ca-mode: conversation home dock slot",
      "ca-mode: conditional hero main shell",
    ]);

    ctx.dispose();

    expect(services.slots.registrations.size).toBe(0);
    expect(services.locale.activeNamespaces.size).toBe(0);
    expect(services.slots.controllers.every((controller) => controller.stopped)).toBe(true);
    expect(
      services.slots.controllers.every((controller) => controller.activeDisposer === undefined),
    ).toBe(true);
  });

  it("removes a slot contribution when its declaration collapses and re-registers it once", () => {
    const services = createServices();
    const ctx = createContext(services);
    plugin.apply(ctx.context);

    for (const key of ["conversation.input.placeholder", "conversation.input.dock"]) {
      services.slots.collapse(key);
      expect(services.slots.registrations.size).toBe(1);
      services.slots.declare(key);
      expect(services.slots.registrations.size).toBe(2);
      expect(registrationIds(services).filter((id) => id.startsWith(`${key}:`))).toHaveLength(1);
    }

    ctx.dispose();
    expect(services.slots.registrations.size).toBe(0);
  });

  it("re-enables the plugin repeatedly without duplicate slot or locale registrations", () => {
    const services = createServices();

    for (let cycle = 0; cycle < 5; cycle += 1) {
      const ctx = createContext(services);
      plugin.apply(ctx.context);
      expect(services.slots.registrations.size).toBe(2);
      expect(services.locale.activeNamespaces.size).toBe(1);
      ctx.dispose();
      expect(services.slots.registrations.size).toBe(0);
      expect(services.locale.activeNamespaces.size).toBe(0);
    }

    const ctx = createContext(services);
    plugin.apply(ctx.context);
    expect(registrationIds(services).sort()).toEqual([
      "conversation.input.dock:skill-studio-ca-mode-home",
      "conversation.input.placeholder:skill-studio-ca-mode-guide",
    ]);
    ctx.dispose();
  });

  it("does not claim normal Sessions and only renders the CA blank home", () => {
    const services = createServices();
    const sessions = {
      list: {
        getSnapshot: () => ({
          byId: {
            "session-normal": {
              blank: true,
              projectionValues: { agentPreset: "standard" },
              retainedBy: { mainView: 1 },
            },
            "session-ca": {
              blank: true,
              projectionValues: { agentPreset: "ca" },
              retainedBy: { mainView: 1 },
            },
            "session-ca-history": {
              blank: false,
              projectionValues: { agentPreset: "ca" },
              retainedBy: { mainView: 1 },
            },
          },
        }),
        subscribe: () => () => {},
      },
    };
    const ctx = createContext(services, sessions);
    plugin.apply(ctx.context);

    const guide = services.slots.registrations.get(
      "conversation.input.placeholder:skill-studio-ca-mode-guide",
    );
    const dock = services.slots.registrations.get(
      "conversation.input.dock:skill-studio-ca-mode-home",
    );
    expect(guide).toBeDefined();
    expect(dock).toBeDefined();
    const select = guide?.options.select as
      | ((owner: { sessionId?: string }) => unknown)
      | undefined;
    expect(select?.({ sessionId: "session-normal" })).toBeNull();
    expect(select?.({ sessionId: "session-ca" })).toEqual({ sessionId: "session-ca" });
    expect(select?.({ sessionId: "session-ca-history" })).toBeNull();

    const dockComponent = dock?.component as
      | ((props: { sessionId?: string; t?: (key: string) => string }) => unknown)
      | undefined;
    createElement.mockClear();
    expect(dockComponent?.({ sessionId: "session-normal", t: (key) => key })).toBeNull();
    expect(createElement).not.toHaveBeenCalled();
    expect(dockComponent?.({ sessionId: "session-ca", t: (key) => key })).not.toBeNull();
    expect(createElement).toHaveBeenCalled();

    ctx.dispose();
    expect(services.slots.registrations.size).toBe(0);
  });

  it("replaces the main Conversation shell only while the CA blank home is active", () => {
    const services = createServices();
    const listeners = new Set<() => void>();
    let snapshot = {
      byId: {
        "session-ca": {
          blank: true,
          projectionValues: { agentPreset: "ca" },
          retainedBy: { mainView: 1 },
        },
      } as Record<
        string,
        {
          blank: boolean;
          projectionValues: { agentPreset: string };
          retainedBy: { mainView: number };
        }
      >,
    };
    const sessions = {
      list: {
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    };
    const ctx = createContext(services, sessions);
    plugin.apply(ctx.context);

    const main = services.slots.registrations.get("main.conversation:main.conversation");
    expect(main?.options.priority).toBe(-100);
    if (main === undefined) throw new Error("main.conversation replacement was not registered");
    const renderFactorySlot = vi.fn((..._args: unknown[]) => ({ type: "factory" }));
    (main.component as (props: unknown) => unknown)({ renderFactorySlot });
    expect(renderFactorySlot).toHaveBeenCalledWith(
      "conversation.content",
      expect.objectContaining({
        variant: "main",
        phase: "hero",
        hero: true,
        headline: "",
      }),
    );

    snapshot = {
      byId: {
        "session-ca": {
          blank: false,
          projectionValues: { agentPreset: "ca" },
          retainedBy: { mainView: 1 },
        },
      },
    };
    for (const listener of listeners) listener();
    expect(services.slots.registrations.has("main.conversation:main.conversation")).toBe(false);

    snapshot = {
      byId: {
        "session-ca": {
          blank: true,
          projectionValues: { agentPreset: "standard" },
          retainedBy: { mainView: 1 },
        },
      },
    };
    for (const listener of listeners) listener();
    expect(services.slots.registrations.has("main.conversation:main.conversation")).toBe(false);

    snapshot = {
      byId: {
        "session-ca": {
          blank: true,
          projectionValues: { agentPreset: "ca" },
          retainedBy: { mainView: 1 },
        },
      },
    };
    for (const listener of listeners) listener();
    expect(services.slots.registrations.has("main.conversation:main.conversation")).toBe(true);

    ctx.dispose();
    expect(services.slots.registrations.size).toBe(0);
  });
});
