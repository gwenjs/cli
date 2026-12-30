/**
 * A small npm registry for the tests that let the real `npm` install a fixture package.
 *
 * It serves what `npm pack` made of a folder. The scope of the package is routed to it with
 * `npm_config_@<scope>:registry`, the way the stack harness does it.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface FixturePackage {
  name: string;
  version: string;
  /** A dist-tag of this version, beside `latest`. */
  tag?: string;
  /** More fields of `package.json`, that the registry serves too. */
  manifest?: Record<string, unknown>;
  /** Path in the package -> content, without `package.json`. */
  files: Record<string, string | Uint8Array>;
}

/** Writes the files of `pkg` in `dir`. */
export async function writePackage(dir: string, pkg: FixturePackage): Promise<void> {
  const manifest = JSON.stringify({ ...pkg.manifest, name: pkg.name, version: pkg.version });
  for (const [file, content] of Object.entries({ "package.json": manifest, ...pkg.files })) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), content);
  }
}

/** Makes `dir` a project of yarn 4, which `yarn` runs there. It takes `@me/*` from `registry`. */
export async function writeYarn4(dir: string, registry: string): Promise<void> {
  const config = {
    yarnPath: createRequire(import.meta.url).resolve("@yarnpkg/cli-dist/bin/yarn.js"),
    nodeLinker: "node-modules",
    enableColors: false, // Else it writes colours in a CI, in the middle of a path.
    enableTelemetry: false,
    npmScopes: { me: { npmRegistryServer: registry } },
    unsafeHttpWhitelist: ["127.0.0.1"],
  };
  await fs.writeFile(path.join(dir, ".yarnrc.yml"), JSON.stringify(config));
  await fs.writeFile(path.join(dir, "yarn.lock"), "");
}

/**
 * Refuses a folder with a link that goes out of it. npm follows the links of `node_modules`, and
 * removes what the `package.json` does not list: also in the folder of someone else.
 */
export async function assertNoLinkOut(dir: string): Promise<void> {
  const root = await fs.realpath(dir);
  for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    const link = path.join(entry.parentPath, entry.name);
    const target = await fs.realpath(link);
    if (!target.startsWith(root + path.sep)) throw new Error(`${link} goes out of ${root}`);
  }
}

export interface NpmRegistry {
  url: string;
  /** The paths npm asked for. */
  requests: string[];
  close(): Promise<void>;
}

/** Packs packages in `workDir`, and serves them. The last version of a package is its `latest`. */
export async function serveNpmPackage(
  workDir: string,
  ...packages: FixturePackage[]
): Promise<NpmRegistry> {
  const packed = await Promise.all(packages.map((each) => packOnce(workDir, each)));

  const requests: string[] = [];
  let url = "";
  const server = createServer((req, res) => {
    const asked = decodeURIComponent(req.url ?? "");
    requests.push(asked);
    const tarball = packed.find(({ file }) => asked === `/${file}`)?.tarball;
    const same = packed.filter(({ name }) => asked === `/${name}`);
    if (same.length > 0) {
      const name = asked.slice(1);
      const versions = same.map(({ version, file, integrity, manifest }) => {
        const dist = { tarball: `${url}${file}`, integrity };
        return [version, { ...manifest, name, version, dist }];
      });
      const tagged = same.flatMap(({ tag, version }) =>
        tag === undefined ? [] : [[tag, version]],
      );
      const packument = {
        name,
        "dist-tags": { latest: same.at(-1)?.version, ...Object.fromEntries(tagged) },
        versions: Object.fromEntries(versions),
        // yarn 4 refuses a version with no date, or with one of today.
        time: Object.fromEntries(same.map(({ version }) => [version, "2026-01-01T00:00:00.000Z"])),
      };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(packument));
    } else if (tarball !== undefined) {
      res.writeHead(200, { "content-type": "application/octet-stream" }).end(tarball);
    } else {
      res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not found"}');
    }
  });
  url = await listen(server);
  return { url, requests, close: closer(server) };
}

type Packed = Awaited<ReturnType<typeof pack>>;
const packs = new Map<string, Packed>();

/**
 * `npm pack` takes half a second, and each test of a file serves the same packages. A pack that
 * failed is not kept.
 */
async function packOnce(workDir: string, pkg: FixturePackage): Promise<Packed> {
  const key = JSON.stringify(pkg);
  const packed = packs.get(key) ?? (await pack(workDir, pkg));
  packs.set(key, packed);
  return packed;
}

async function pack(workDir: string, pkg: FixturePackage) {
  const { name, version, tag, manifest } = pkg;
  const source = path.join(workDir, "packages", name, version);
  await writePackage(source, pkg);
  await run("npm", ["pack", "--ignore-scripts"], { cwd: source });
  const file = (await fs.readdir(source)).find((each) => each.endsWith(".tgz"));
  if (file === undefined) throw new Error("npm pack wrote no tarball");
  const tarball = await fs.readFile(path.join(source, file));
  const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
  return { name, version, tag, file, manifest, tarball, integrity };
}

/** A registry that takes the request and never answers. `asked` ends with the first request. */
export async function serveSilence(): Promise<NpmRegistry & { asked: Promise<void> }> {
  const requests: string[] = [];
  let onRequest = (): void => undefined;
  const asked = new Promise<void>((resolve) => (onRequest = resolve));
  const server = createServer((req) => {
    requests.push(req.url ?? "");
    onRequest();
  });
  return { url: await listen(server), requests, asked, close: closer(server) };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the registry has no port");
  return `http://127.0.0.1:${address.port}/`;
}

const closer = (server: Server) => (): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
