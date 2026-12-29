// THROW-AWAY: a home connection. One HTTP proxy, and one pipe for all that goes through it: 20 Mbit/s
// down, 5 Mbit/s up, 40 ms more for each round trip. Every byte of npm goes there, TLS included.
import http from "node:http";
import net from "node:net";

const [outerPort, innerPort, registryPort] = process.argv.slice(2).map(Number);
const DOWN = 20e6;
const UP = 5e6;
const ONE_WAY = 20;
/** What a connection can have on its way: more than what the pipe holds in one round trip. */
const WINDOW = 256 * 1024;
/** Known by this proxy only: a request that goes around it fails. */
const LOCAL = "gwen-registry.test";
const totals = { down: 0, up: 0, hosts: {} };

/**
 * The bytes leave one after the other at `rate`, whatever the connection, and arrive later. One line
 * and one timer: two timers can fire in the wrong order, and the bytes would arrive mixed.
 */
const pipe = (rate, key) => {
  let free = 0;
  let timer;
  const line = [];
  const deliver = () => {
    timer = undefined;
    while (line.length > 0 && line[0].at <= performance.now()) line.shift().arrive();
    if (line.length > 0) timer = setTimeout(deliver, line[0].at - performance.now());
  };
  const send = (bytes, arrive) => {
    free = Math.max(performance.now(), free) + (bytes * 8000) / rate;
    line.push({ at: free + ONE_WAY, arrive });
    timer ??= setTimeout(deliver, ONE_WAY);
  };
  return (from, to) => {
    let waiting = 0;
    from.on("data", (chunk) => {
      for (let at = 0; at < chunk.length; at += 16384) {
        const part = chunk.subarray(at, at + 16384);
        waiting += part.length;
        send(part.length, () => {
          totals[key] += part.length;
          waiting -= part.length;
          if (!to.destroyed) to.write(part);
          if (waiting < WINDOW / 2) from.resume();
        });
      }
      if (waiting >= WINDOW) from.pause();
    });
    from.on("end", () => send(0, () => to.end()));
  };
};
const down = pipe(DOWN, "down");
const up = pipe(UP, "up");
net
  .createServer({ allowHalfOpen: true }, (client) => {
    const inner = net.connect({ port: innerPort, host: "127.0.0.1", allowHalfOpen: true });
    client.on("error", () => inner.destroy());
    inner.on("error", () => client.destroy());
    client.on("close", () => inner.destroy());
    // The handshake of a connection is one round trip too.
    client.pause();
    down(inner, client);
    setTimeout(() => up(client, inner), 2 * ONE_WAY);
    setTimeout(() => client.resume(), 2 * ONE_WAY);
  })
  .listen(outerPort, "127.0.0.1");

const where = (host, port) => (host === LOCAL ? { host: "127.0.0.1", port: registryPort } : { host, port });
const count = (host, bytes) => (totals.hosts[host] = (totals.hosts[host] ?? 0) + bytes);
const inner = http.createServer((request, response) => {
  if (request.url === "/totals") return response.end(JSON.stringify(totals));
  const url = new URL(request.url);
  if (url.hostname === "sink.test") {
    request.resume();
    return request.on("end", () => response.end("ok"));
  }
  const headers = { ...request.headers, host: url.host };
  const asked = http.request(
    { ...where(url.hostname, url.port || 80), method: request.method, path: url.pathname + url.search, headers },
    (answer) => {
      response.writeHead(answer.statusCode, answer.rawHeaders);
      answer.on("data", (chunk) => count(url.hostname, chunk.length));
      answer.pipe(response);
    },
  );
  asked.on("error", () => response.destroy());
  request.pipe(asked);
});
inner.on("connect", (request, client, head) => {
  const [host, port] = request.url.split(":");
  const server = net.connect(where(host, Number(port)), () => {
    client.write("HTTP/1.1 200 Connection established\r\n\r\n");
    server.write(head);
    server.on("data", (chunk) => count(host, chunk.length));
    server.pipe(client).pipe(server);
  });
  server.on("error", () => client.destroy());
  client.on("error", () => server.destroy());
});
inner.keepAliveTimeout = 60_000;
inner.listen(innerPort, "127.0.0.1", () => console.log("the slow connection is ready"));
