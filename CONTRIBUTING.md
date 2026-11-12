# Contributing

1. Make one behavior-focused change per pull request.
2. Preserve UML 2.5 semantics. Positions belong only in the `omp-uml-modeler` XMI extension.
3. Add or update a deterministic test when behavior changes.
4. Run `bun test tests/*.test.ts` before opening a pull request.
5. Keep the editor self-contained: no CDN, analytics, or external network dependency.

Bug reports should include the smallest model or XMI document that reproduces the issue and the OMP version.
