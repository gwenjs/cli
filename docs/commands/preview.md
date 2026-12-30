# gwen preview

Preview the production build locally. Run `gwen build` first to generate the output directory.

## Usage

```bash
gwen preview [options]
```

## Options

| Option   | Alias | Type   | Default | Description                      |
| -------- | ----- | ------ | ------- | -------------------------------- |
| `--port` | `-p`  | string | `4173`  | Preview server port (1024–65535) |

## Global Options

| Option      | Alias | Type    | Description            |
| ----------- | ----- | ------- | ---------------------- |
| `--verbose` | `-v`  | boolean | Show detailed logs     |
| `--debug`   |       | boolean | Show debug information |

## Examples

```bash
# Preview on default port 4173
gwen preview

# Preview on a custom port
gwen preview --port 8080
gwen preview -p 8080
```

## Notes

- Port must be an integer between 1024 and 65535. An invalid port exits with code 4.
- When the server answers, the command writes `Preview ready at <url>` on stdout. A script can wait for this text, for example Playwright with `wait: { stdout: /Preview ready at/ }`. With `vite: { preview: { strictPort: true } }`, a port that is taken stops the command with code 1, and the text is not written.
- Run `gwen build` before `gwen preview` to generate the `dist/` output.
- The preview reads `gwen.config.ts`, as the build does. It stops with an error when this file is missing or not valid. `--port` wins over `vite.preview.port`. Without both, the port is 4173. With `vite: { base: "/game/" }`, the game is at `http://localhost:4173/game/`.
