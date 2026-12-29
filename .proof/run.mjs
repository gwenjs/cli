// A shell drops a variable with `@` in its name: the address of the scope is in a user `.npmrc`.
// THROW-AWAY: the path of a new user, on the cli and the kit as they would be published.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "proof-"));
const registry = execFileSync("npm", ["config", "get", "@gwenjs:registry"], { encoding: "utf8" }).trim();
if (!registry.startsWith("http://127.0.0.1:")) throw new Error(`not the stack: ${registry}`);
const say = (text) => console.log(`\n##### ${text}`);
const npmrc = path.join(root, "user.npmrc");
fs.writeFileSync(npmrc, `@gwenjs:registry=${registry}\n`);
const run = (command, args, cwd, env = {}) =>
  execFileSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, npm_config_userconfig: npmrc, ...env } });
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

const response = await fetch(`${registry}-/user/org.couchdb.user:proof`, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "proof", password: "proof-password", email: "proof@example.com" }),
});
const { token } = await response.json();
const userconfig = path.join(root, "publish.npmrc");
fs.writeFileSync(userconfig, `${registry.replace("http:", "")}:_authToken=${token}\n@gwenjs:registry=${registry}\n`);
const publish = (dir) =>
  run("npm", ["publish", "--ignore-scripts", "--registry", registry, "--userconfig", userconfig, "--tag", "integration"], dir);

say("the kit, built from integration/hooks");
const kit = path.join(root, "kit");
run("git", ["clone", "--quiet", "--depth", "1", "--branch", "integration/hooks", "https://github.com/gwenjs/platformer-2d", kit], root);
run("git", ["log", "-1", "--oneline"], kit);
const template = read(path.join(kit, "template/package.json"));
const wanted = { ...template.dependencies, ...template.devDependencies };
const manifest = read(path.join(kit, "package.json"));
for (const name of Object.keys(manifest.devDependencies))
  if (name.startsWith("@gwenjs/")) manifest.devDependencies[name] = "integration";
write(path.join(kit, "package.json"), manifest);
fs.rmSync(path.join(kit, "pnpm-lock.yaml"));
fs.writeFileSync(path.join(kit, ".npmrc"), `@gwenjs:registry=${registry}\n`);
run("pnpm", ["install", "--no-frozen-lockfile"], kit);
run("pnpm", ["build"], kit);

say("each package that is not out yet, at the version that the template asks");
const versions = {};
for (const [name, range] of Object.entries(wanted)) {
  if (!name.startsWith("@gwenjs/") || range.includes("-")) continue;
  const version = range.replace("^", "");
  let dir = kit;
  if (name !== manifest.name) {
    dir = path.join(root, name.replace("/", "-"));
    fs.mkdirSync(dir);
    run("npm", ["pack", `${name}@integration`, "--pack-destination", dir], root);
    const [tarball] = fs.readdirSync(dir);
    run("tar", ["-xzf", tarball, "--strip-components=1"], dir);
    fs.rmSync(path.join(dir, tarball));
  }
  const pkg = read(path.join(dir, "package.json"));
  console.log(`${name}: ${pkg.version} -> ${version}`);
  // npm runs `prepare` of a folder that it publishes, even with `--ignore-scripts`.
  const { prepare: _, ...scripts } = pkg.scripts ?? {};
  write(path.join(dir, "package.json"), { ...pkg, scripts, version });
  publish(dir);
  versions[name] = version;
}

const cache = path.join(root, "modules.json");
write(cache, {
  fetchedAt: Date.now(),
  data: {
    version: "1",
    generatedAt: new Date().toISOString(),
    presets: [
      { name: "platformer-2d", modules: [], template: { npm: manifest.name, version: wanted[manifest.name] } },
    ],
    modules: [],
  },
});

const start = Date.now();
const time = () => `${Math.round((Date.now() - start) / 1000)} s after the start`;
const user = path.join(root, "user");
fs.mkdirSync(user);
say("npx @gwenjs/cli init my-game --preset platformer-2d");
run("npx", ["--yes", `@gwenjs/cli@${versions["@gwenjs/cli"]}`, "init", "my-game", "--preset", "platformer-2d"], user, {
  GWEN_REGISTRY_CACHE_PATH: cache,
  GWEN_REGISTRY_TTL_MS: "3600000",
});
const game = path.join(user, "my-game");
const before = fs.readFileSync(path.join(game, "package.json"), "utf8");
console.log(before);
say(`npm install, with the ranges as they are written (${time()})`);
run("npm", ["install", "--no-audit", "--no-fund"], game);
if (fs.readFileSync(path.join(game, "package.json"), "utf8") !== before) throw new Error("package.json changed");
run("npm", ["ls", "--depth=0"], game);
for (const script of ["format:check", "lint", "typecheck", "build"]) {
  say(`npm run ${script} (${time()})`);
  run("npm", ["run", script], game);
}
say(`npx playwright install chromium (${time()})`);
run("npx", ["playwright", "install", "chromium"], game);
say(`npm run dev: the level is played with the keys (${time()})`);
fs.copyFileSync(path.join(import.meta.dirname, "play-dev.mjs"), path.join(game, "play-dev.mjs"));
run("node", ["play-dev.mjs"], game);
fs.rmSync(path.join(game, "play-dev.mjs"));
say(`npm test: the game is played in a browser (${time()})`);
run("npm", ["test"], game);
say(`all passed (${time()})`);
