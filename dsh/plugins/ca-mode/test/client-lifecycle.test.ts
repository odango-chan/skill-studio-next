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

const { default: plugin, heroVersionEligible } = await import("../src/client.js");

function createSlotsService(): FakeSlotsService {
  const declared = new Set(["conversation.input.placeholder", "conversation.hero.headline"]);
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
    __DSH_BOOT__: { release: { version: "0.4.0" } },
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
  it("keeps the custom Hero off below DSH 0.4.0.RC1", () => {
    for (const version of [
      "0.2.2-rc.5",
      "0.3.0-rc.4",
      "0.3.0-rc.5",
      "0.4.0-alpha.1",
      "0.4.0-beta.3",
      "0.4.0-rc.0",
      "0.4.0.RC0",
    ]) {
      globalScope.window = {
        location: { pathname: "/" },
        __DSH_BOOT__: { release: { version } },
        fetch: async () => ({ ok: false, status: 404, json: async () => null }),
      };
      const services = createServices();
      const ctx = createContext(services);
      plugin.apply(ctx.context);
      expect(registrationIds(services)).toEqual([
        "conversation.input.placeholder:skill-studio-ca-mode-guide",
      ]);
      expect(ctx.labels()).not.toContain("ca-mode: conversation hero headline slot");
      ctx.dispose();
    }
    expect(heroVersionEligible("0.4.0-alpha.1")).toBe(false);
    expect(heroVersionEligible("0.4.0-rc.1")).toBe(true);
    expect(heroVersionEligible("0.4.0.RC1")).toBe(true);
    expect(heroVersionEligible(undefined)).toBe(false);
  });

  it("accepts DSH 0.4.0.RC1 and every later version when the official Hero Slot is declared", () => {
    for (const version of [
      "0.4.0.RC1",
      "0.4.0.RC2",
      "0.4.0-rc.1",
      "0.4.0",
      "0.4.1-alpha.1",
      "0.5.0",
      "1.0.0",
      "0.4.0+build.7",
    ]) {
      globalScope.window = {
        location: { pathname: "/" },
        __DSH_BOOT__: { release: { version } },
        fetch: async () => ({ ok: false, status: 404, json: async () => null }),
      };
      const services = createServices();
      const ctx = createContext(services);
      plugin.apply(ctx.context);
      expect(registrationIds(services).sort()).toEqual([
        "conversation.hero.headline:skill-studio-ca-mode-headline",
        "conversation.input.placeholder:skill-studio-ca-mode-guide",
      ]);
      ctx.dispose();
    }

    globalScope.window = {
      location: { pathname: "/" },
      __DSH_BOOT__: { release: { version: "0.4.0" } },
      fetch: async () => ({ ok: false, status: 404, json: async () => null }),
    };
    const services = createServices();
    services.slots.collapse("conversation.hero.headline");
    const ctx = createContext(services);
    plugin.apply(ctx.context);
    expect(registrationIds(services)).toEqual([
      "conversation.input.placeholder:skill-studio-ca-mode-guide",
    ]);
    services.slots.declare("conversation.hero.headline");
    expect(registrationIds(services).sort()).toEqual([
      "conversation.hero.headline:skill-studio-ca-mode-headline",
      "conversation.input.placeholder:skill-studio-ca-mode-guide",
    ]);
    ctx.dispose();
  });

  it("registers the guide placeholder and official headline slot in one activation and removes them on dispose", () => {
    const services = createServices();
    const ctx = createContext(services);

    plugin.apply(ctx.context);

    expect(registrationIds(services).sort()).toEqual([
      "conversation.hero.headline:skill-studio-ca-mode-headline",
      "conversation.input.placeholder:skill-studio-ca-mode-guide",
    ]);
    expect(services.slots.controllers).toHaveLength(2);
    expect(services.locale.activeNamespaces.size).toBe(1);
    expect(ctx.labels()).toEqual([
      "ca-mode: locale dictionary",
      "ca-mode: conversation guide slot",
      "ca-mode: conversation hero headline slot",
    ]);
    const registeredKeys = [...services.slots.registrations.values()].map((record) => record.key);
    for (const retired of [
      "main.conversation",
      "conversation.content",
      "conversation.input.dock",
    ]) {
      expect(registeredKeys).not.toContain(retired);
    }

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

    for (const key of ["conversation.input.placeholder", "conversation.hero.headline"]) {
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
      "conversation.hero.headline:skill-studio-ca-mode-headline",
      "conversation.input.placeholder:skill-studio-ca-mode-guide",
    ]);
    ctx.dispose();
  });

  it("uses the official root-scoped headline HOC only for the CA blank home", () => {
    const services = createServices();
    type ActiveSession = "session-standard" | "session-ca" | "session-ca-history";
    let activeId: ActiveSession = "session-standard";
    const sessions = {
      list: {
        getSnapshot: () => ({
          byId: {
            "session-standard": {
              blank: true,
              projectionValues: { agentPreset: "standard" },
              retainedBy: { mainView: activeId === "session-standard" ? 1 : 0 },
            },
            "session-ca": {
              blank: true,
              projectionValues: { agentPreset: "ca" },
              retainedBy: { mainView: activeId === "session-ca" ? 1 : 0 },
            },
            "session-ca-history": {
              blank: false,
              projectionValues: { agentPreset: "ca" },
              retainedBy: { mainView: activeId === "session-ca-history" ? 1 : 0 },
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
    const headline = services.slots.registrations.get(
      "conversation.hero.headline:skill-studio-ca-mode-headline",
    );
    expect(guide).toBeDefined();
    expect(headline).toBeDefined();
    expect(headline?.options.order).toBe(-100);
    const select = guide?.options.select as
      | ((owner: { sessionId?: string }) => unknown)
      | undefined;
    expect(select?.({ sessionId: "session-standard" })).toBeNull();
    expect(select?.({ sessionId: "session-ca" })).toEqual({ sessionId: "session-ca" });
    expect(select?.({ sessionId: "session-ca-history" })).toBeNull();

    const headlineComponent = headline?.component as
      | ((props: { children?: unknown; t?: (key: string) => string }) => unknown)
      | undefined;
    const defaultHeadline = { type: "default-headline" };
    const t = (key: string) => key;
    createElement.mockClear();
    expect(headlineComponent?.({ children: defaultHeadline, t })).toBe(defaultHeadline);
    expect(createElement).not.toHaveBeenCalled();

    activeId = "session-ca-history";
    expect(headlineComponent?.({ children: defaultHeadline, t })).toBe(defaultHeadline);

    activeId = "session-ca";
    createElement.mockClear();
    expect(headlineComponent?.({ children: defaultHeadline, t })).not.toBe(defaultHeadline);
    expect(createElement.mock.calls[0]?.[2]).toBe("home.title");
    expect(createElement.mock.calls[1]?.[2]).toBe("home.subtitle");
    expect(createElement.mock.calls[2]?.[0]).toBe("span");
    expect(createElement.mock.calls[2]?.[1]).toMatchObject({
      "data-skill-studio": "ca-mode-headline",
    });

    expect(services.slots.registrations.has("main.conversation:main.conversation")).toBe(false);
    expect(
      [...services.slots.registrations.values()].some((record) =>
        ["main.conversation", "conversation.content", "conversation.input.dock"].includes(
          record.key,
        ),
      ),
    ).toBe(false);
    ctx.dispose();
    expect(services.slots.registrations.size).toBe(0);
  });
});
