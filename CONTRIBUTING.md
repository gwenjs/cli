# Contributing

## Setup

This repository uses pnpm.

```sh
pnpm install
```

## Quality gate

These commands must pass before a change is ready:

```sh
pnpm format
pnpm lint
pnpm typecheck
pnpm test
```

The tests play the generated game in Chromium: install it once with `pnpm exec playwright install chromium`.
