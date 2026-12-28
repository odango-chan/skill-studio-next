# SKILL Studio CA Mode

This bundle owns the DSH-side CA Mode foundation: the CA Agent preset, the
managed display-language channel, the localized entry copy and the existing C3
Workspace Binding bridge.

It is intentionally small:

- the bundle registers the `ca` Agent Preset through DSH's official Agent
  Preset declaration. The preset composes a CA Agent persona with DSH-native
  file, terminal, search, web, todo and compaction tools. It does not implement
  an Agent loop, Session, tool, permission, filesystem or terminal;
- while this bundle is selected, `ca` is the default for new Sessions. A user
  profile patch can still choose another default, and disabling the bundle
  restores the shipped default;
- the browser half registers one DSH locale namespace (`skillStudio.caMode`)
  with `zh` and `en` dictionaries and follows the active DSH locale through the
  official `ctx.locale` service. In a blank Session using the `ca` preset it
  contributes the composer guide through `conversation.input.placeholder`. Only
  on DSH `0.4.0.RC1` or newer whose runtime also declares the
  official root-scoped `conversation.hero.headline` HOC Slot does it register a
  layer in that Slot. That layer replaces only the standalone blank-home headline with the
  localized CA Mode title and subtitle. The native Preview badge,
  `conversation.header`, Workspace controls and Composer remain DSH-owned. When
  the current main-view Session is not the CA blank home, the layer returns the
  wrapped default headline unchanged. The bundle never registers
  `main.conversation` or calls `conversation.content` for the Hero. No upstream
  source, DOM, CSS or private interface is modified. It never registers a
  second i18n runtime or language selector;
- in a managed C instance, the extension serves `vscode.env.language` on the
  existing loopback adapter. The browser half applies the mapped DSH locale
  (`zh` or `en`, unsupported languages fall back to `en`) with
  `ctx.locale.setLocale()` and posts an observed-locale acknowledgement. A
  standalone DSH serves no such route and keeps its own locale. No language
  change restarts DSH, creates a Session or rebuilds the iframe;
- the Host half registers three authenticated, same-origin routes under
  `/__skill-studio/ca/workspace/`;
- the browser half reads the revision C serves through the existing loopback
  adapter and asks the Host to move the current DSH Session with the native
  `ctx.workingDirectory.set(agent, path)` API;
- the acknowledgement carries the Host's read-back of the Session directory and
  Session id. A failed or unsupported move is never reported as applied.
- Host-side updates are serialized per Session. A newer C revision supersedes a
  queued or in-flight older revision; a delayed request from an earlier
  Extension Host lifetime is rejected using C's bridge generation and revision
  ticket rather than its restarted revision counter.
- every new C state, including `apply=false` states with no target, advances a
  Host-verifiable revision fence. A state with no target uses the fence route
  instead of the set route, so an older in-flight set is cancelled before it
  can commit. If a fenced native set committed anyway, the Host restores the
  directory observed before that set, unless a user change is detected.
- cwd events are attributed by the exact native Session event `seq` recorded
  from the post-commit Session log for the bridge's own sets, and by the active
  expected target/restore target. A delayed old bridge event therefore does not
  become MANUAL, while a real external event to an old target (with a new seq)
  is still recorded as external and aborts the in-flight set.
- a fence is considered settled only after a matching 2xx response, a verified
  409 `stale-revision` whose echoed Host stamp is newer, or a fully identified
  501 `settled: true` unsupported response. A closed Session still receives a
  fence: the Host advances its request state, cancels its queued/executing set,
  waits for that work to drain or restore, and only then returns the
  identity-matched result. When the native workingDirectory service is absent,
  the Host advances the fence and returns the complete request identity with
  `settled: true`; 404, 400, other 5xx, network failures, unverified 409s and
  identity-mismatched 501s stay retryable, withhold ACKs that would claim a safe
  takeover, and log the Session, revision, outcome and retry result.
- switching DSH Sessions fences the old Session with the current C revision
  before touching the new one, even when the old Session has already left DSH's
  live agents set, and keeps MANUAL/FOLLOW and external state per Session so one
  Session never inherits another's manual choice.

It does not create Sessions, copy project files, choose a root for a multi-root
workspace, create a directory, fall back to the user's home directory, open a
second port, or manage themes. The durable DSH Workspace registry is a separate
concept from the Session working directory this bridge updates.

The editor (`ca/editor.open`) hook is not implemented by this bundle.

## DSH version requirement

The official root-scoped `conversation.hero.headline` HOC Slot was introduced in
DSH `0.4.0-alpha.1` (upstream commit
`8af1ae3c028acecac0f35b4dcd74133e486f3c09`). It is not present in
`0.2.2-rc.5`, `0.3.0-rc.4` or `0.3.0-rc.5`, and the extension's current
compatibility series remains `0.2.2`.

The client gate is intentionally stricter than "the Slot exists":

- `window.__DSH_BOOT__.release.version` must be at or above `0.4.0.RC1`.
  Both DSH's display spelling (`0.4.0.RC1`) and SemVer spelling
  (`0.4.0-rc.1`) are accepted; RC1 itself and later prerelease/stable versions
  qualify, while earlier alpha/beta/RC builds do not.
- `slots.inject("conversation.hero.headline", ...)` must actually observe the
  official declaration at runtime. A future `0.4.x` build without the Slot
  stays native because registration never runs.

On every ineligible build only the native headline is rendered. The bundle does
not fall back to shadowing `main.conversation`, calling `conversation.content`
itself, DOM/CSS injection or a private interface. `SUPPORTED_DSH_SERIES` is not
changed by this gate. Runtime capability is still checked independently: the
official Slot must actually be declared before the Hero layer is registered.
The previously recorded `0.4.0-alpha.1` evidence remains historical evidence
for the earlier API shape, not acceptance of the new RC1 minimum.

DSH currently stores user-declared Agent Preset metadata as plain strings and
localizes only shipped preset ids. The `ca` preset uses the English fallback
name and description; localized preset metadata remains blocked upstream.

## Acceptance-only native cwd seam

When `SSN_C3_ACCEPTANCE_NATIVE_CWD=1` is set explicitly by an isolated
acceptance run, the Host also registers
`/__skill-studio/ca/acceptance/native-working-directory`. It calls DSH's native
`workingDirectory.set` outside the bridge's request coordination so the real
external-event/MANUAL path can be exercised. It is absent in normal runs and
is not part of the product protocol.
