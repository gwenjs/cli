/** The files of a folder, served on a free port: what a host does with the `dist` of a game. */

import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".json": "application/json",
};

export interface StaticServer {
  url: string;
  close(): Promise<void>;
}

export async function serveFolder(root: string): Promise<StaticServer> {
  const server = createServer((req, res) => {
    const file = path.join(root, new URL(req.url ?? "/", "http://x").pathname);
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
    url: `http://localhost:${address.port}/`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
