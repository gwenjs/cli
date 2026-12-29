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
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface FixturePackage {
  name: string;
  version: string;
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

/** Packs `pkg` in `workDir`, and serves it on a free port of this machine. */
export async function serveNpmPackage(workDir: string, pkg: FixturePackage): Promise<NpmRegistry> {
  const source = path.join(workDir, "package");
  await writePackage(source, pkg);
  await run("npm", ["pack", "--ignore-scripts", "--pack-destination", workDir], { cwd: source });
  const packed = (await fs.readdir(workDir)).find((file) => file.endsWith(".tgz"));
  if (packed === undefined) throw new Error("npm pack wrote no tarball");
  const tarball = await fs.readFile(path.join(workDir, packed));
  const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;

  const requests: string[] = [];
  let url = "";
  const server = createServer((req, res) => {
    const asked = decodeURIComponent(req.url ?? "");
    requests.push(asked);
    if (asked === `/${pkg.name}`) {
      const dist = { tarball: `${url}tarball.tgz`, integrity };
      const version = { ...pkg.manifest, name: pkg.name, version: pkg.version, dist };
      const packument = {
        name: pkg.name,
        "dist-tags": { latest: pkg.version },
        versions: { [pkg.version]: version },
      };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(packument));
    } else if (asked === "/tarball.tgz") {
      res.writeHead(200, { "content-type": "application/octet-stream" }).end(tarball);
    } else {
      res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not found"}');
    }
  });
  url = await listen(server);
  return { url, requests, close: closer(server) };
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
