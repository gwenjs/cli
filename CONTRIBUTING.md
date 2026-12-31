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

The tests compile the CLI once, then start that `gwen`: a type error in `src` stops them all. In watch mode, `gwen` is compiled again before each new run. A change in `src` does not run again a test that only starts `gwen`: press `a` to run them all.
