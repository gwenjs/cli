/** The files of a folder, served on a free port: what a host does with the `dist` of a game. */

import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

export interface StaticServer {
  url: string;
  close(): Promise<void>;
}

/** The files answer under `base`, and nothing answers beside it. */
export async function serveFolder(root: string, base = "/"): Promise<StaticServer> {
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://x");
    if (!pathname.startsWith(base)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const file = path.join(root, "/", pathname.slice(base.length));
    const target = file.endsWith("/") ? path.join(file, "index.html") : file;
    fs.readFile(target).then(
      (body) => {
        res.writeHead(200, {
          "content-type": MIME[path.extname(target)] ?? "application/octet-stream",
        });
        res.end(body);
      },
      () => {
        res.writeHead(404);
        res.end();
      },
    );
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return {
    url: `http://localhost:${address.port}${base}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
