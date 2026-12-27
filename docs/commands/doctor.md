# gwen doctor

Run a suite of project health checks and report the results. Useful for diagnosing environment or setup issues.

## Usage

```bash
gwen doctor
```

## Checks Performed

| Check                   | What it verifies                                        |
| ----------------------- | ------------------------------------------------------- |
| Node.js version         | Node.js ≥ 18 is installed                               |
| `gwen.config.ts` exists | Config file is present in the current directory         |
| `gwen.config.ts` parses | Config can be loaded without errors                     |
| WASM binary             | Every WASM file that the installed `@gwenjs/core` exports is present |
| Contract requirements   | Each hard service of a registry module in `gwen.config.ts` has a provider among the configured modules |

## Example Output

```
✓ Node.js version: v22.0.0
✓ gwen.config.ts exists: /my-game/gwen.config.ts
✓ gwen.config.ts parses: /my-game/gwen.config.ts
✓ WASM binary: ./wasm/light/gwen_core_bg.wasm, ./wasm/physics2d/gwen_core_bg.wasm, ./wasm/physics3d/gwen_core_bg.wasm
✓ contract requirements satisfied: 2 module(s) checked

All checks passed ✓
```

## Notes

- Exits with code 1 if any check fails.
- If `gwen.config.ts` is not found, run `gwen init` to scaffold a new project.
- The requirements check reads the module registry (cache, network, then the bundled copy). A module that is not in the registry is skipped. A hard service that no registry entry provides is not reported.
- When the check fails, each line names the module, the service, and the registry modules that provide it. Run `gwen add <package>` to add one.
- The WASM check asks the `@gwenjs/core` installed in the project folder where its WASM files are (its `exports`), not the copy of the CLI. A missing file is named in the message.
- If a WASM file is missing, run your package manager install (`npm install` / `pnpm install`) again.
