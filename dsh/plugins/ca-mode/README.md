# SKILL Studio CA Mode — workspace bridge

This bundle owns the DSH-side half of C3 Workspace Binding.

It is intentionally small:

- the Host half registers two authenticated, same-origin routes under
  `/__skill-studio/ca/workspace/`;
- the browser half reads the revision C serves through the existing loopback
  adapter and asks the Host to move the current DSH Session with the native
  `ctx.workingDirectory.set(agent, path)` API;
- the acknowledgement carries the Host's read-back of the Session directory and
  Session id. A failed or unsupported move is never reported as applied.

It does not create Sessions, copy project files, choose a root for a multi-root
workspace, create a directory, fall back to the user's home directory, open a
second port, or manage themes. The durable DSH Workspace registry is a separate
concept from the Session working directory this bridge updates.

The editor (`ca/editor.open`) hook is not implemented by this bundle.
