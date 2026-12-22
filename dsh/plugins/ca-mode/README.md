# SKILL Studio CA Mode — workspace bridge

This bundle owns the DSH-side half of C3 Workspace Binding.

It is intentionally small:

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
- a fence is considered settled only after a matching 2xx response or a verified
  409 `stale-revision` whose echoed Host stamp is newer. 404, 400, 5xx, network
  failures and unverified 409s stay retryable, withhold ACKs that would claim a
  safe takeover, and log the Session, revision, outcome and retry result.
- switching DSH Sessions fences the old Session with the current C revision
  before touching the new one, and keeps MANUAL/FOLLOW and external state per
  Session so one Session never inherits another's manual choice.

It does not create Sessions, copy project files, choose a root for a multi-root
workspace, create a directory, fall back to the user's home directory, open a
second port, or manage themes. The durable DSH Workspace registry is a separate
concept from the Session working directory this bridge updates.

The editor (`ca/editor.open`) hook is not implemented by this bundle.

## Acceptance-only native cwd seam

When `SSN_C3_ACCEPTANCE_NATIVE_CWD=1` is set explicitly by an isolated
acceptance run, the Host also registers
`/__skill-studio/ca/acceptance/native-working-directory`. It calls DSH's native
`workingDirectory.set` outside the bridge's request coordination so the real
external-event/MANUAL path can be exercised. It is absent in normal runs and
is not part of the product protocol.
