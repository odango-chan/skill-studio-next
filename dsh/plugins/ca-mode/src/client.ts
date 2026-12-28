/**
 * Browser half of CA Mode.
 *
 * DSH's client-module loader materializes the generated `lib/client.js` from
 * this file. The plugin runs the existing C3 workspace bridge, synchronizes
 * the managed DSH locale through the official `ctx.locale` service, and
 * contributes the CA Mode-specific home copy through official UI slots. It
 * never implements an Agent loop, Session, tool, permission or second port.
 */

import { bridgeUrls } from "./contract.js";
import { CA_MODE_LOCALE_NAMESPACE, en, zh } from "./i18n.js";
import { LocaleSyncRuntime, localeBridgeUrls } from "./locale-sync.js";
import { WorkspaceRuntime, type WorkspaceRuntimeEnvironment } from "./runtime.js";

interface BrowserWindowLike {
  readonly location: { readonly pathname: string };
  readonly __DSH_BOOT__?: {
    readonly release?: { readonly version?: unknown };
  };
  fetch(
    url: string,
    init?: Record<string, unknown>,
  ): Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;
}

interface SessionSummaryLike {
  readonly id?: string;
  readonly retainedBy?: Readonly<Record<string, number>>;
  readonly blank?: boolean;
  readonly projectionValues?: Readonly<Record<string, unknown>>;
}

interface SessionListLike {
  getSnapshot(): { readonly byId: Readonly<Record<string, SessionSummaryLike | undefined>> };
  subscribe(listener: () => void): () => void;
}

interface SessionsServiceLike {
  readonly list: SessionListLike;
}

interface UiSessionLike {
  readonly adapter?: {
    readonly current?: {
      getSnapshot(): {
        readonly key?: unknown;
        readonly props?: Readonly<Record<string, unknown>>;
      };
      subscribe?(listener: () => void): () => void;
    };
  };
}

interface LocaleSnapshotLike {
  readonly active: string;
}

interface CaModeLocaleService {
  getLocale(): LocaleSnapshotLike;
  setLocale(id: string): void;
  register(
    namespace: string,
    dictionaries: Readonly<Record<string, Readonly<Record<string, string>>>>,
  ): () => void;
}

interface CaModeSlotsService {
  inject(key: string, callback: () => () => void): () => void;
  register(options: Record<string, unknown>, component: unknown): () => void;
}

/** The subset of the Cordis client context this plugin uses. */
export interface CaModeClientContext {
  readonly sessions?: SessionsServiceLike;
  readonly slots?: CaModeSlotsService;
  readonly locale?: CaModeLocaleService;
  get?<T>(name: string): T | undefined;
  effect(fn: () => (() => void) | undefined, label: string): void;
}

/** A Cordis object plugin: identity, service dependency, activation. */
export interface CaModeClientPlugin {
  readonly name: string;
  readonly inject: readonly string[];
  apply(ctx: CaModeClientContext): void;
}

function browserWindow(): BrowserWindowLike | null {
  const scope = globalThis as { window?: BrowserWindowLike };
  return scope.window ?? null;
}

/** The preset id this bundle declares in `cordis.patch.yml`. */
export const CA_MODE_AGENT_PRESET_ID = "ca";

/**
 * The official Hero Slot is supported from DSH 0.4.0.RC1 onward.
 *
 * DSH publishes RC versions using both its display spelling (0.4.0.RC1) and
 * SemVer spelling (0.4.0-rc.1). Normalize both forms and compare SemVer
 * precedence so RC1 itself and every later prerelease/stable release qualify.
 */
const HERO_MIN_VERSION = {
  major: 0,
  minor: 4,
  patch: 0,
  prerelease: ["rc", 1] as const,
};

interface ParsedDshVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly (number | string)[];
}

function parseDshVersion(value: string): ParsedDshVersion | null {
  const normalized = value
    .trim()
    .replace(/^(v?\d+\.\d+\.\d+)\.(alpha|beta|rc)(\d+)$/iu, "$1-$2.$3");
  const match =
    /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(
      normalized,
    );
  if (match === null) return null;
  const prerelease = match[4]
    ? match[4]
        .split(".")
        .map((identifier) =>
          /^\d+$/u.test(identifier) ? Number(identifier) : identifier.toLowerCase(),
        )
    : [];
  if (
    prerelease.some(
      (identifier) => typeof identifier === "number" && !Number.isSafeInteger(identifier),
    )
  ) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

function comparePrerelease(
  left: readonly (number | string)[],
  right: readonly (number | string)[],
): number {
  if (left.length === 0) return right.length === 0 ? 0 : 1;
  if (right.length === 0) return -1;
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === b) continue;
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (typeof a === "number" && typeof b === "number") return a < b ? -1 : 1;
    if (typeof a === "number") return -1;
    if (typeof b === "number") return 1;
    return a < b ? -1 : 1;
  }
  return left.length === right.length ? 0 : left.length < right.length ? -1 : 1;
}

/** True when the reported DSH version is at least 0.4.0.RC1. */
export function heroVersionEligible(version: unknown): boolean {
  if (typeof version !== "string") return false;
  const parsed = parseDshVersion(version);
  if (parsed === null) return false;
  for (const [actual, required] of [
    [parsed.major, HERO_MIN_VERSION.major],
    [parsed.minor, HERO_MIN_VERSION.minor],
    [parsed.patch, HERO_MIN_VERSION.patch],
  ] as const) {
    if (actual !== required) return actual > required;
  }
  return comparePrerelease(parsed.prerelease, HERO_MIN_VERSION.prerelease) >= 0;
}

/**
 * Capability is checked twice: the version must be eligible and
 * `slots.inject('conversation.hero.headline', ...)` only registers when DSH
 * actually declares the official Slot. A future 0.4.x that omits the Slot
 * therefore stays native too instead of relying on a version comparison alone.
 */
function heroSlotAllowed(window: BrowserWindowLike | null): boolean {
  return heroVersionEligible(window?.__DSH_BOOT__?.release?.version);
}

/** React is supplied by the DSH browser module table, not bundled here. */
const React = require("react") as {
  createElement(
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ): unknown;
  useSyncExternalStore<T>(subscribe: (listener: () => void) => () => void, getSnapshot: () => T): T;
};

interface SlotComponentProps {
  readonly sessionId?: string;
  readonly t?: (key: string) => string;
}

/** The current DSH main-view Session id, or null when no Session is selected. */
export function currentSessionId(ctx: CaModeClientContext): string | null {
  const ui =
    typeof ctx.get === "function"
      ? ctx.get<UiSessionLike>("uiSession")
      : (undefined as UiSessionLike | undefined);
  const current = ui?.adapter?.current?.getSnapshot?.();
  const fromUi = current?.props?.sessionId ?? current?.key;
  if (typeof fromUi === "string" && fromUi !== "") return fromUi;
  const list = ctx.sessions?.list.getSnapshot();
  if (list === undefined) return null;
  for (const [id, summary] of Object.entries(list.byId)) {
    if (summary === undefined) continue;
    const retained = summary.retainedBy;
    const mainView = retained === undefined ? 0 : (retained.mainView ?? 0);
    if (mainView > 0) return id;
  }
  return null;
}

/** True only for the blank home of a Session using the CA preset. */
export function isCaModeBlankHome(
  ctx: CaModeClientContext,
  sessionId: string | undefined,
): boolean {
  if (sessionId === undefined) return false;
  const summary = ctx.sessions?.list.getSnapshot().byId[sessionId];
  const preset = summary?.projectionValues?.agentPreset;
  return (
    summary?.blank === true &&
    // A new blank Session may not have a recorded preset yet. This bundle
    // declares CA as the profile default, so the unrecorded blank home is CA
    // Mode; an explicit Standard/Chat selection records its id and hides it.
    (preset === undefined || preset === CA_MODE_AGENT_PRESET_ID)
  );
}

function useCaModeBlankHome(ctx: CaModeClientContext, sessionId: string | undefined): boolean {
  const list = ctx.sessions?.list;
  if (list === undefined) return false;
  return React.useSyncExternalStore(
    (listener) => list.subscribe(listener),
    () => isCaModeBlankHome(ctx, sessionId),
  );
}

/**
 * Whether the main-view Session is the CA blank home. `conversation.hero.headline`
 * is root-scoped (it has no Session owner prop), so read the current Session from
 * the existing uiSession/sessions services and subscribe to both changes.
 */
function useCurrentCaModeBlankHome(ctx: CaModeClientContext): boolean {
  const list = ctx.sessions?.list;
  if (list === undefined) return false;
  const ui =
    typeof ctx.get === "function"
      ? ctx.get<UiSessionLike>("uiSession")
      : (undefined as UiSessionLike | undefined);
  const current = ui?.adapter?.current;
  return React.useSyncExternalStore(
    (listener) => {
      const disposers: Array<() => void> = [list.subscribe(listener)];
      if (current?.subscribe !== undefined) disposers.push(current.subscribe(listener));
      return () => {
        for (const dispose of disposers.splice(0).reverse()) dispose();
      };
    },
    () => isCaModeBlankHome(ctx, currentSessionId(ctx) ?? undefined),
  );
}

function mountCaModeHome(ctx: CaModeClientContext): void {
  const slots = ctx.slots;
  const locale = ctx.locale;
  if (slots === undefined || locale === undefined) return;
  /** The CA Mode guide is the only placeholder shown for a blank CA Session. */
  const CaModeGuide = (props: SlotComponentProps): unknown => {
    const active = useCaModeBlankHome(ctx, props.sessionId);
    if (!active) return null;
    return props.t?.("home.guide") ?? null;
  };
  /**
   * Root-scoped official HOC Slot around the standalone blank home's default
   * headline. Omitting `children` replaces only that headline text; the native
   * Preview badge remains after the Slot output. Returning `children` when the
   * current main-view Session is not the CA blank home changes nothing for
   * normal DSH/Chat Sessions. The lower order makes this layer outermost so the
   * shipped account-greeting layer cannot replace the CA title while it is active.
   */
  const CaModeHeadline = (props: {
    readonly children?: unknown;
    readonly t?: (key: string) => string;
  }): unknown => {
    const active = useCurrentCaModeBlankHome(ctx);
    if (!active) return props.children;
    const t = props.t;
    if (t === undefined) return props.children;
    return React.createElement(
      "span",
      {
        "data-skill-studio": "ca-mode-headline",
        style: {
          display: "inline-flex",
          flexDirection: "column",
          alignItems: "center",
          minWidth: 0,
          maxWidth: "100%",
          textAlign: "center",
          fontFamily: "inherit",
        },
      },
      React.createElement("span", { style: { overflowWrap: "anywhere" } }, t("home.title")),
      React.createElement(
        "span",
        {
          style: {
            color: "var(--dsw-alias-label-secondary)",
            fontSize: "12px",
            fontWeight: 400,
            lineHeight: "18px",
            overflowWrap: "anywhere",
          },
        },
        t("home.subtitle"),
      ),
    );
  };
  ctx.effect(
    () => locale.register(CA_MODE_LOCALE_NAMESPACE, { zh, en }),
    "ca-mode: locale dictionary",
  );
  // `slots.inject()` returns the controller for one declaration-bound
  // contribution, and the callback returns the registration disposer. Both
  // disposers must belong to the plugin effect so a plugin unload / re-enable
  // tears the contribution down before the next activation registers it.
  ctx.effect(
    () =>
      slots.inject("conversation.input.placeholder", () =>
        slots.register(
          {
            name: "conversation.input.placeholder",
            id: "skill-studio-ca-mode-guide",
            locale: CA_MODE_LOCALE_NAMESPACE,
            select: (owner: SlotComponentProps) =>
              isCaModeBlankHome(ctx, owner.sessionId) ? { sessionId: owner.sessionId } : null,
          },
          CaModeGuide,
        ),
      ),
    "ca-mode: conversation guide slot",
  );
  if (heroSlotAllowed(browserWindow())) {
    ctx.effect(
      () =>
        slots.inject("conversation.hero.headline", () =>
          slots.register(
            {
              name: "conversation.hero.headline",
              id: "skill-studio-ca-mode-headline",
              order: -100,
              locale: CA_MODE_LOCALE_NAMESPACE,
            },
            CaModeHeadline,
          ),
        ),
      "ca-mode: conversation hero headline slot",
    );
  }
}

const plugin: CaModeClientPlugin = {
  name: "skill-studio-ca-mode",
  inject: ["sessions", "slots", "locale"],
  apply(ctx) {
    const page = browserWindow();
    if (page === null) return;

    // The CA Mode locale dictionary and home slots work in standalone DSH too.
    mountCaModeHome(ctx);

    const urls = bridgeUrls(page.location.pathname);
    if (urls !== null) {
      ctx.effect(() => {
        const environment: WorkspaceRuntimeEnvironment = {
          ...urls,
          fetch: (url, init) => page.fetch(url, init as Record<string, unknown> | undefined),
          getCurrentSessionId: () => currentSessionId(ctx),
          now: () => Date.now(),
          setInterval: (callback, ms) => setInterval(callback, ms),
          clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
          setTimeout: (callback, ms) => setTimeout(callback, ms),
          clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
          log: () => {},
        };
        const runtime = new WorkspaceRuntime(environment);
        return runtime.start();
      }, "ca-mode: workspace binding bridge");
    }

    // Managed display-language synchronization. A standalone page never
    // constructs this runtime; even on a managed path, a 404 means the route
    // is absent and no `setLocale` call is made.
    const localeUrls = localeBridgeUrls(page.location.pathname);
    if (localeUrls !== null) {
      const locale = ctx.locale;
      if (locale !== undefined) {
        ctx.effect(() => {
          const runtime = new LocaleSyncRuntime({
            ...localeUrls,
            fetch: (url, init) => page.fetch(url, init as Record<string, unknown> | undefined),
            locale: {
              getLocale: () => locale.getLocale(),
              setLocale: (id) => locale.setLocale(id),
            },
            now: () => Date.now(),
            setInterval: (callback, ms) => setInterval(callback, ms),
            clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
            log: () => {},
          });
          return runtime.start();
        }, "ca-mode: managed locale sync");
      }
    }
  },
};

export default plugin;
