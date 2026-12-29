# gwen eject

Copy one actor of a kit into the game, to change it. The rest of the game stays on the kit.

## Usage

```bash
gwen eject <kit> [actor]
```

Without `actor`, the command lists the actors of the kit. The kit is an installed package.

## Example

```
$ gwen eject @gwenjs/platformer-2d Hero
✔ src/actors/Hero.ts is yours now.

To use it, change its import:

src/scenes/Level.ts:7
  - import { Hero } from "@gwenjs/platformer-2d/player";
  + import { Hero } from "../actors/Hero";
```

The command shows each line of `src/` that imports or exports the actor by its name. It changes none: you do. Until then, the scene still plays the actor of the kit.

The file calls the public parts of the kit only. You can change it, or replace its parts one by one. An update of the kit does not change your file. Its first line says which version of the kit it comes from.

The file is under the licence that its kit gives to it, which can be another one than the licence of the kit. For `@gwenjs/platformer-2d`, it is [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/): use it for anything, with no condition. The kit that it imports stays under MPL-2.0. For another kit, read its README.

## When it stops

It then writes nothing, and its exit code is `4`.

- `… is not installed in this game`: run `gwen add <kit>`, from the folder of the game.
- `… has no actor Boss to copy. It has: …`: take a name of the list.
- `src/actors/Hero.ts is already there`: rename or remove your file. The command never writes over one.

## For the author of a kit

List the actors in the `package.json` of the kit, and ship one file for each:

```json
"gwen": {
  "eject": { "Hero": { "file": "./dist/eject/Hero.ts", "from": "@me/my-kit/player" } }
}
```

- `file` is the file to copy, in the package. The command copies it as it is, so it must import public entries only: no relative path.
- `from` is the entry that exports the actor. The command looks for it in the imports of the game.
- Give the actor of the file another name than the one of the kit in `defineActor`: the engine keeps one actor of each name.
- Say which licence the copy has, in the README of the kit and at the top of each file.
