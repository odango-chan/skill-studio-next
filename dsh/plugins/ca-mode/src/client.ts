/**
 * Browser half of the CA Mode workspace bridge.
 *
 * DSH's client-module loader materializes the generated `lib/client.js` from
 * this file. The plugin observes the current main-view Session and runs the
 * bridge runtime against the same-origin loopback endpoints. It does not
 * render UI, touch the theme, or create Sessions.
 */

import { bridgeUrls } from "./contract.js";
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
    };
  };
}

/** The subset of the Cordis client context this plugin uses. */
export interface CaModeClientContext {
  readonly sessions?: SessionsServiceLike;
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

const plugin: CaModeClientPlugin = {
  name: "skill-studio-ca-mode",
  inject: ["sessions"],
  apply(ctx) {
    const page = browserWindow();
    const urls = bridgeUrls(page?.location.pathname ?? "");
    if (page === null || urls === null) return;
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
  },
};

export default plugin;
