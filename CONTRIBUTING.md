# Contributing to NumerAI

Use Node 22.12+ (22 or 24 LTS) and npm. Fork or clone the repository, install with `npm ci`, and run `npm run dev`. The local server opens the studio automatically. `npm run dev -- --no-open` keeps it terminal-only. Reload the browser after frontend edits; restart the process after server edits.

Before submitting a pull request:

```bash
npm run check
npm audit
npm pack
```

`npm run check` builds the interface before API tests so the production-serving test exercises real assets. `npm test` runs Vitest independently; run `npm run build` first on a fresh checkout. Tests cover hand-calculated forward passes, activation extremes, malformed models, dimension changes, command interpretation, API state transitions, concurrent revision checks, port errors, graceful shutdown, and fixed-width digit entry.

Keep numerical code independent of UI and Node.js. Preserve the dynamically sized version-1 model format or explicitly introduce a versioned migration. Resource safeguards belong in runtime configuration, not hardcoded architecture caps. Preflight new allocations, honor supplied budgets in every engine path, preserve models on rejected operations, and never silently discard parameters. Add meaningful numerical or integration tests for behavior changes, including architectures beyond prior sizes and budget rejection. New commands should use strict supported patterns, include useful fallback messages, and appear in help and the README. Optional provider integrations should implement the adapter contract and keep the default local interpreter fully functional.

For UI changes, verify desktop and narrow layouts, keyboard access, actual engine state updates, JSON import/export, and error states. Do not include external fonts, analytics, hosted model calls, or other runtime network requirements in the default studio.

Keep pull requests focused. Describe the problem, the resulting behavior, and how it was verified. Open an issue for a bug with the command or JSON model, input vector, expected output, actual output, and Node/OS versions. Remove personal data from example models and screenshots.

All contributions are under the project's MIT license. This MVP focuses on dense feedforward execution and inspection. Transformer architectures, large-model training, GPU acceleration, distributed computing, and cloud deployment are outside its current scope.
