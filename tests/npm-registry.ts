/**
 * A small npm registry for the tests that let the real `npm` install a fixture package.
 *
 * It serves what `npm pack` made of a folder. The scope of the package is routed to it with
 * `npm_config_@<scope>:registry`, the way the stack harness does it.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface FixturePackage {
  name: string;
  version: string;
  /** Path in the package -> content. `package.json` is written from `name` and `version`. */
  files: Record<string, string | Uint8Array>;
}

/** Writes the files of `pkg` in `dir`. */
export async function writePackage(dir: string, pkg: FixturePackage): Promise<void> {
  const manifest = JSON.stringify({ name: pkg.name, version: pkg.version });
  for (const [file, content] of Object.entries({ "package.json": manifest, ...pkg.files })) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), content);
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
      const version = { name: pkg.name, version: pkg.version, dist };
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the registry has no port");
  url = `http://127.0.0.1:${address.port}/`;
  return {
    url,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
