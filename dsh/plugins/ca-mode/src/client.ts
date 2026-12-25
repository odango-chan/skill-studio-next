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

interface UiWorkspaceLike {
  openWorkspace(workspaceId: string, beforeOpen?: (sessionId: string) => void): Promise<void>;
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

interface CaHeroMainProps {
  readonly renderFactorySlot: (name: string, props: Readonly<Record<string, unknown>>) => unknown;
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
  /** CA Mode hero title/subtitle above the native Workspace controls. */
  const CaModeHomeDock = (props: SlotComponentProps): unknown => {
    const active = useCaModeBlankHome(ctx, props.sessionId);
    if (!active) return null;
    const t = props.t;
    if (t === undefined) return null;
    return React.createElement(
      "div",
      {
        "data-skill-studio": "ca-mode-hero-title",
        style: {
          // The dock is a direct flex item of the native hero stack through
          // display:contents slot outlets. Negative order moves it above the
          // native hero title row, while the workspace row and composer stay
          // in their original order.
          order: -1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "2px",
          maxWidth: "100%",
          padding: "0 16px 8px",
          textAlign: "center",
          fontFamily: "inherit",
        },
      },
      React.createElement(
        "div",
        {
          style: {
            color: "var(--dsw-alias-label-primary)",
            fontSize: "26px",
            fontWeight: 500,
            lineHeight: "32px",
            overflowWrap: "anywhere",
          },
        },
        t("home.title"),
      ),
      React.createElement(
        "div",
        {
          style: {
            color: "var(--dsw-alias-label-secondary)",
            fontSize: "12px",
            lineHeight: "18px",
            overflowWrap: "anywhere",
          },
        },
        t("home.subtitle"),
      ),
    );
  };
  /**
   * The shipped main Conversation occurrence does not pass the `headline`
   * owner prop to `conversation.content`. Replacing the `main.conversation`
   * single slot only while this is the CA blank home lets us call the official
   * factory with `headline: ""`; an empty string suppresses both the default
   * title and preview badge while the localized CA title above supplies the
   * visible copy. The registration is disposed as soon as the Session leaves
   * the CA blank-home state, restoring the shipped shell unchanged.
   */
  const CaHeroMain = (props: CaHeroMainProps): unknown => {
    const uiWorkspace =
      typeof ctx.get === "function"
        ? ctx.get<UiWorkspaceLike>("uiWorkspace")
        : (undefined as UiWorkspaceLike | undefined);
    return props.renderFactorySlot("conversation.content", {
      variant: "main",
      phase: "hero",
      hero: true,
      headline: "",
      onWorkspaceSelected: (workspaceId: string, adopt: (sessionId: string) => void) => {
        if (uiWorkspace === undefined) {
          return Promise.reject(new Error("uiWorkspace service unavailable"));
        }
        return uiWorkspace.openWorkspace(workspaceId, adopt);
      },
    });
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
  ctx.effect(
    () =>
      slots.inject("conversation.input.dock", () =>
        slots.register(
          {
            name: "conversation.input.dock",
            id: "skill-studio-ca-mode-home",
            order: 5,
            locale: CA_MODE_LOCALE_NAMESPACE,
          },
          CaModeHomeDock,
        ),
      ),
    "ca-mode: conversation home dock slot",
  );
  ctx.effect(
    () =>
      slots.inject("main.conversation", () => {
        let mainDisposer: (() => void) | null = null;
        const syncMainShell = (): void => {
          const shouldReplace = isCaModeBlankHome(ctx, currentSessionId(ctx) ?? undefined);
          if (shouldReplace && mainDisposer === null) {
            mainDisposer = slots.register(
              { name: "main.conversation", priority: -100 },
              CaHeroMain,
            );
          } else if (!shouldReplace && mainDisposer !== null) {
            mainDisposer();
            mainDisposer = null;
          }
        };
        const disposers: Array<() => void> = [];
        const list = ctx.sessions?.list;
        if (list !== undefined) disposers.push(list.subscribe(syncMainShell));
        const ui =
          typeof ctx.get === "function"
            ? ctx.get<UiSessionLike>("uiSession")
            : (undefined as UiSessionLike | undefined);
        const current = ui?.adapter?.current;
        if (current?.subscribe !== undefined) disposers.push(current.subscribe(syncMainShell));
        syncMainShell();
        return () => {
          for (const dispose of disposers) dispose();
          if (mainDisposer !== null) {
            mainDisposer();
            mainDisposer = null;
          }
        };
      }),
    "ca-mode: conditional hero main shell",
  );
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
