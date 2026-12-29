// THROW-AWAY: what the cache of npm holds, at its size on the network. npm keeps the lists of versions
// unzipped, and they travel zipped: they are zipped again here. A package is kept as it travels.
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

export function cacheOf(dir) {
  const read = { packages: 0, lists: 0, "lists unzipped": 0, hosts: {} };
  const seen = new Set();
  for (const file of fs.readdirSync(path.join(dir, "_cacache/index-v5"), { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    for (const line of fs.readFileSync(path.join(file.parentPath, file.name), "utf8").split("\n")) {
      if (line === "") continue;
      const { key, integrity } = JSON.parse(line.slice(line.indexOf("\t") + 1));
      if (!integrity || seen.has(integrity)) continue;
      seen.add(integrity);
      const [algorithm, hash] = integrity.split(/-(.*)/);
      const hex = Buffer.from(hash, "base64").toString("hex");
      const body = path.join(dir, "_cacache/content-v2", algorithm, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
      if (!fs.existsSync(body)) continue;
      const bytes = fs.readFileSync(body);
      const isPackage = bytes[0] === 0x1f && bytes[1] === 0x8b;
      const size = isPackage ? bytes.length : gzipSync(bytes).length;
      read[isPackage ? "packages" : "lists"] += size / 1e6;
      if (!isPackage) read["lists unzipped"] += bytes.length / 1e6;
      const host = /https?:\/\/([^/:]+)/.exec(key)?.[1] ?? "?";
      read.hosts[host] = (read.hosts[host] ?? 0) + size / 1e6;
    }
  }
  return read;
}
