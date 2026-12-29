# gwen info

Show what the game really contains: its modules, as a tree with their final options and who gave each one, then the rest of the config.

## Usage

```bash
gwen info [options]
```

## Options

| Option      | Alias | Type    | Description                    |
| ----------- | ----- | ------- | ------------------------------ |
| `--json`    |       | boolean | Print the same content as JSON |
| `--verbose` | `-v`  | boolean | Show detailed logs             |
| `--debug`   |       | boolean | Show debug information         |

## Example Output

Shortened: the command shows every option.

```
/my-game/gwen.config.ts

Modules
├─ @gwenjs/input
│       players: 2  (game)
└─ @me/platformer
   │    gravity: 900  (game)
   └─ @gwenjs/physics2d
           gravity.x: 0  (@me/platformer)
           gravity.y: 900  (@me/platformer)

Config
  engine.maxEntities: 10000
  engine.variant: "physics2d"
```

A module that another one brings is under it. The options are the final ones: the values of the game, over the ones of the kit, over the defaults of the module.

After each option, in brackets, who gave its value:

- `(game)`: `gwen.config.ts`;
- `(@me/platformer)`: the module of that name, which brings this one;
- `(default)`: the module itself.

## JSON

`--json` prints an object with three keys:

| Key          | Content                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------- |
| `configFile` | Path of the config                                                                       |
| `modules`    | A list of `{ name, broughtBy?, options, sources }`. A module is after the ones it brings |
| `config`     | The rest of the config                                                                   |

`sources` has one entry for each value of `options`: `{ path, from, module?, at? }`. `path` is the list of its keys, `from` is `"game"`, `"module"` or `"default"`. `at` is the place in the config where the value is written, or where the game writes its own:

```json
{
  "path": ["gravity", "y"],
  "from": "module",
  "module": "@me/platformer",
  "at": "modules.1.modules.physics2d.gravity.y"
}
```

```bash
gwen info --json | jq '.config.engine'
gwen info --json | jq '.modules[] | select(.broughtBy == "@me/platformer") | .name'
```

## Notes

- A module that the game lists is at the top of the tree, even when a kit brings it too. A module that two kits bring is under the first one.
- The command runs the `setup` of each module, as a build does.
- What a module changes in the config of Vite from its `setup` is not shown.
- What JSON cannot say is a short text: `"[function]"`, `"[Map]"` for an object of a class, `"[getter]"`, or `"[circular]"` for an object that holds itself and is already written.
- Exits with code 2 if `gwen.config.ts` is not found or is not valid. The message gives the reason.
- The logs go to stderr, and so does what a module prints. A program that a module starts can still write on stdout.
