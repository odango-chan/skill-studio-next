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
  contributes the composer guide and a compact subtitle/tagline through official
  slots. It never registers a second i18n runtime or language selector;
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

## Native Workspace and per-Workspace Session navigation

The managed VS Code target is resolved against DSH's native Workspace registry,
not treated as a Session cwd alias:

- each VS Code root is idempotently registered through
  \`ctx.workspaces.create({ path })\` when it is not already registered;
- the active target is matched by the Workspace's canonical path. The original
  Session Workspace membership is never rewritten;
- the last Session selected in each Workspace is remembered separately in the
  managed DSH browser profile, keyed by the native Workspace id. The value is
  only a preference: before restoration, the Session must still exist, remain
  a member of that Workspace, and not be archived;
- a valid remembered Session is opened through DSH's native
  \`ctx.uiWorkspace.openSession(sessionId)\` navigation. If there is no valid
  remembered Session, \`openWorkspace(workspaceId)\` uses DSH's native
  connect/create path rather than manufacturing a Session in the bridge;
- manual Session selection updates that Workspace's remembered Session. A
  switch to another VS Code project does not overwrite the first project's
  Session choice;
- C3 working-directory synchronization remains separate and runs only after
  native Workspace/Session navigation has settled. The Host still verifies the
  actual Session cwd before acknowledging the target.

This preference does not migrate Session history or change its original
Workspace membership. It is local to the managed DSH browser profile; it is
not synchronized across devices or DSH profiles. When a Workspace or Session
has been removed, archived, or moved, stale preference entries are ignored and
replaced only after a later valid selection.

It does not copy project files, choose a root for a multi-root workspace, fall
back to the user's home directory, open a second port, or manage themes.

The editor (`ca/editor.open`) hook is not implemented by this bundle.

## Pinned-version limitations

DeepSeek Harness `0.3.0-rc.2` has no official Slot for the main new-session
headline. Only an embedded `conversation.content` Factory occurrence accepts a
`headline` prop; the main occurrence used by the new-session page does not.
The CA Mode title therefore cannot replace `Into the Unknown` through the
official Slot API in this version. This bundle does not patch upstream source,
inject CSS/DOM, or shadow the shipped `main` panel to fake it. The blocked
scenario and the minimal upstream change are tracked in the engineering Issue.

The same version stores user-declared Agent Preset metadata as plain strings and
localizes only shipped preset ids. The `ca` preset uses the English fallback
name and description; localized preset metadata remains blocked upstream.

## Acceptance-only native cwd seam

When `SSN_C3_ACCEPTANCE_NATIVE_CWD=1` is set explicitly by an isolated
acceptance run, the Host also registers
`/__skill-studio/ca/acceptance/native-working-directory`. It calls DSH's native
`workingDirectory.set` outside the bridge's request coordination so the real
external-event/MANUAL path can be exercised. It is absent in normal runs and
is not part of the product protocol.
