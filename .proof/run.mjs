// A shell drops a variable with `@` in its name: the address of the scope is in a user `.npmrc`.
// THROW-AWAY: the path of a new user, on the cli and the kit as they would be published.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cacheOf } from "./cache.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "proof-"));
const registry = execFileSync("npm", ["config", "get", "@gwenjs:registry"], { encoding: "utf8" }).trim();
if (!registry.startsWith("http://127.0.0.1:")) throw new Error(`not the stack: ${registry}`);
const say = (text) => console.log(`\n##### ${text}`);
// The harness sets it, and it would win over the `.npmrc` of the slow connection.
delete process.env["npm_config_@gwenjs:registry"];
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

// From here, a home connection: `slow.mjs`. The publishing above was at full speed.
const [outer, inner] = [48_720, 48_721];
const port = new URL(registry).port;
const proxy = `http://127.0.0.1:${outer}`;
const slow = spawn("node", [path.join(import.meta.dirname, "slow.mjs"), outer, inner, port], {
  stdio: ["ignore", "pipe", "inherit"],
});
await once(slow.stdout, "data");
const totals = async () => (await fetch(`http://127.0.0.1:${inner}/totals`)).json();
const curl = (args) => execFileSync("curl", ["--silent", "--show-error", "--fail", "--output", os.devNull, ...args], { encoding: "utf8" });
const through = ["--proxy", proxy, "--noproxy", ""];
const mbits = (bytesPerSecond) => `${((bytesPerSecond * 8) / 1e6).toFixed(1)} Mbit/s`;
const speed = (args, key) => mbits(Number(curl(["--write-out", `%{${key}}`, ...args])));
const tarball = "@gwenjs/core/-/core-" + execFileSync("npm", ["view", "@gwenjs/core@integration", "version", "--registry", registry], { encoding: "utf8", env: { ...process.env, npm_config_userconfig: npmrc } }).trim() + ".tgz";
const FAR = "https://registry.npmjs.org/next/-/next-15.0.0.tgz";
const sent = path.join(root, "sent.bin");
fs.writeFileSync(sent, Buffer.alloc(3_000_000, 1));
const witness = (when) => {
  say(`witness, ${when}`);
  const first = (args) => `${Math.round(Number(curl(["--write-out", "%{time_starttransfer}", ...args])) * 1000)} ms`;
  const near = `http://gwen-registry.test:${port}/`;
  console.log(`without the limit: npm ${speed([FAR], "speed_download")}, throw-away registry ${speed([registry + tarball], "speed_download")}, first byte of the registry ${first([registry + "-/ping"])}`);
  console.log(`with the limit:    npm ${speed([...through, FAR], "speed_download")}, throw-away registry ${speed([...through, near + tarball], "speed_download")}, first byte of the registry ${first([...through, near + "-/ping"])}, sent ${speed([...through, "--upload-file", sent, "http://sink.test/sent"], "speed_upload")}`);
};

const table = [];
try {
  witness("before");
  const cacheDir = path.join(root, "empty-npm-cache");
  const browsers = path.join(root, "empty-browsers");
  for (const dir of [cacheDir, browsers]) if (fs.existsSync(dir)) throw new Error(`${dir} is not empty`);
  console.log("the cache of npm and the folder of the browsers do not exist");
  const slowRc = path.join(root, "slow.npmrc");
  fs.writeFileSync(
    slowRc,
    `@gwenjs:registry=http://gwen-registry.test:${port}/\nproxy=${proxy}\nhttps-proxy=${proxy}\nnoproxy=\ncache=${cacheDir}\n`,
  );
  const env = { npm_config_userconfig: slowRc, PLAYWRIGHT_BROWSERS_PATH: browsers };
  /** Runs one step, with its time and what came through the slow connection. */
  const step = async (name, command, args, cwd, more = {}) => {
    say(name);
    const [before, start] = [await totals(), performance.now()];
    run(command, args, cwd, { ...env, ...more });
    const [seconds, after] = [(performance.now() - start) / 1000, await totals()];
    const hosts = Object.entries(after.hosts)
      .map(([host, bytes]) => [host, bytes - (before.hosts[host] ?? 0)])
      .filter(([, bytes]) => bytes > 0)
      .map(([host, bytes]) => `${host} ${(bytes / 1e6).toFixed(1)}`);
    table.push({ name, seconds: seconds.toFixed(1), "MB down": ((after.down - before.down) / 1e6).toFixed(1), "MB up": ((after.up - before.up) / 1e6).toFixed(2), hosts: hosts.join(", ") });
    return seconds;
  };

  const user = path.join(root, "user");
  fs.mkdirSync(user);
  const game = path.join(user, "my-game");
  const init = await step("npx init", "npx", ["--yes", `@gwenjs/cli@${versions["@gwenjs/cli"]}`, "init", "my-game", "--preset", "platformer-2d"], user, {
    GWEN_REGISTRY_CACHE_PATH: cache,
    GWEN_REGISTRY_TTL_MS: "3600000",
  });
  const install = await step("npm install", "npm", ["install"], game);
  const held = cacheOf(cacheDir);
  const came = table.reduce((sum, row) => sum + Number(row["MB down"]), 0);
  console.log("the cache of npm holds, in MB on the network:", held);
  console.log(`through the slow connection: ${came.toFixed(1)} MB`);
  if (held.packages + held.lists > came) throw new Error("something went around the slow connection");
  await step("browser of the test (not needed to play)", "npx", ["playwright", "install", "chromium"], game, { HTTPS_PROXY: proxy });
  fs.copyFileSync(path.join(import.meta.dirname, "play-dev.mjs"), path.join(game, "play-dev.mjs"));
  const timeFile = path.join(root, "playable");
  await step("npm run dev", "node", ["play-dev.mjs"], game, { PROOF_TIME: timeFile });
  const dev = Number(fs.readFileSync(timeFile, "utf8")) / 1000;
  witness("after");
  say("the result");
  console.table(table);
  console.log(`npm run dev, until the page says its keys: ${dev.toFixed(1)} s`);
  console.log(`TO PLAY: ${init.toFixed(1)} + ${install.toFixed(1)} + ${dev.toFixed(1)} = ${(init + install + dev).toFixed(1)} s`);
} finally {
  slow.kill();
}
