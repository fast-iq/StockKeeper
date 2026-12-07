// The gateway itself: a localhost HTTP proxy with two behaviors:
//   CONNECT host:port  -> tunnel (direct, or through a pooled free proxy)
//   GET http://abs/uri -> forward   (direct, or through a pooled free proxy)
// TLS passes through CONNECT untouched, so upstream proxies never see page
// content — only SNI/metadata. Pool selection uses the probed quality scores.

import http from "node:http";
import net from "node:net";
import { PassThrough } from "node:stream";
import type { Duplex } from "node:stream";
import { decide } from "./policy.js";
import type { ProxyPool } from "./pool.js";

export interface GatewayMetrics {
  connectTotal: number;
  poolOk: number;
  poolFail: number;
  directTotal: number;
  rejected: number;
  /** Written by the prober between request handling. */
  probedTotal?: number;
  lastCycle?: { ts: string; probed: number; ok: number } | null;
}

const ATTEMPTS = 5;
// Same reasoning as the prober: pooled free proxies may need >6 s end-to-end
// from far-away egresses. Overridable via env for nearby-proxy setups.
const PER_UPSTREAM_TIMEOUT_MS =
  Number(process.env.GATEWAY_UPSTREAM_TIMEOUT_S ?? 12) * 1000;
const TUNNEL_IDLE_MS = 120_000;

interface Upstream {
  addr: string;
  host: string;
  port: number;
}

function splitAddr(addr: string): Upstream {
  const idx = addr.lastIndexOf(":");
  return { addr, host: addr.slice(0, idx), port: Number(addr.slice(idx + 1)) };
}

function connectViaUpstream(
  up: Upstream,
  targetHost: string,
  targetPort: number,
): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: up.host, port: up.port });
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(err);
    };
    sock.setTimeout(PER_UPSTREAM_TIMEOUT_MS, () =>
      fail(new Error("upstream-timeout")),
    );
    sock.on("error", fail);
    sock.on("connect", () => {
      sock.write(
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n\r\n`,
      );
    });
    let head = "";
    const onData = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) return;
      const statusLine = head.slice(0, head.indexOf("\r\n"));
      if (!/\s200(\s|$)/.test(statusLine))
        return fail(new Error(`upstream refused: ${statusLine}`));
      settled = true;
      sock.removeListener("data", onData);
      sock.removeListener("error", fail);
      sock.setTimeout(0);
      const leftover = head.slice(end + 4);
      if (leftover.length) {
        // Server pipelined data before we stopped reading: replay it.
        const prepend = new PassThrough();
        prepend.write(leftover);
        sock.pipe(prepend);
        (sock as unknown as { __prepend?: Duplex }).__prepend = prepend;
        return resolve(prepend);
      }
      resolve(sock);
    };
    sock.on("data", onData);
  });
}

function pipeBidirectional(a: Duplex, b: Duplex): void {
  const cleanup = () => {
    a.destroy();
    b.destroy();
  };
  const idle = (s: Duplex) => {
    if (s instanceof net.Socket) s.setTimeout(TUNNEL_IDLE_MS, cleanup);
  };
  idle(a);
  idle(b);
  a.on("error", cleanup);
  b.on("error", cleanup);
  a.on("close", () => b.destroy());
  b.on("close", () => a.destroy());
  a.pipe(b);
  b.pipe(a);
}

function directConnect(host: string, port: number): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    sock.setTimeout(10_000, () => {
      sock.destroy();
      reject(new Error("direct-timeout"));
    });
    sock.once("error", (e) => {
      sock.destroy();
      reject(e);
    });
    sock.once("connect", () => {
      sock.setTimeout(0);
      resolve(sock);
    });
  });
}

export function createGatewayServer(
  pool: ProxyPool,
  metrics: GatewayMetrics,
): http.Server {
  const server = http.createServer((req, res) => {
    const url = req.url ?? "";
    if (url === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    if (url === "/status") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...metrics, pool: pool.snapshot() }));
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("absolute-form URL or CONNECT expected");
      return;
    }
    // Plain (non-CONNECT) absolute-form request.
    const target = new URL(url);
    const port =
      Number(target.port) || (target.protocol === "https:" ? 443 : 80);
    const route = decide(target.hostname, port);
    if (route === "reject") {
      metrics.rejected += 1;
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("port not allowed");
      return;
    }
    const forward = async () => {
      if (route === "direct") {
        metrics.directTotal += 1;
        const upstream = await directConnect(target.hostname, port);
        const head = `${req.method} ${target.pathname}${target.search} HTTP/1.1\r\n${Object.entries(
          req.headers,
        )
          .filter(([k]) => k.toLowerCase() !== "proxy-connection")
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
          .join("\r\n")}\r\n\r\n`;
        (upstream as Duplex).write(head);
        req.pipe(upstream as Duplex);
        (upstream as Duplex).pipe(res);
        return;
      }
      const candidates = pool.pickForRequest(ATTEMPTS);
      for (const entry of candidates) {
        // Plain HTTP through a proxy = resend the same absolute-form request.
        const c = splitAddr(entry.addr);
        const up = net.connect({ host: c.host, port: c.port });
        try {
          await new Promise<void>((resolve, reject) => {
            up.setTimeout(PER_UPSTREAM_TIMEOUT_MS, () =>
              reject(new Error("t")),
            );
            up.once("error", reject);
            up.once("connect", () => resolve());
          });
          const head = `${req.method} ${url} HTTP/1.1\r\n${Object.entries(
            req.headers,
          )
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
            .join("\r\n")}\r\n\r\n`;
          up.write(head);
          req.pipe(up);
          up.pipe(res);
          metrics.poolOk += 1;
          return;
        } catch {
          up.destroy();
          metrics.poolFail += 1;
        }
      }
      res.writeHead(502, { "content-type": "text/plain" });
      res.end("no usable upstream proxy");
      return;
    };
    forward().catch(() => {
      if (!res.headersSent)
        res.writeHead(502, { "content-type": "text/plain" });
      res.end("forward failed");
    });
  });

  server.on("connect", (req, clientSocket, head) => {
    metrics.connectTotal += 1;
    const [hostRaw, portRaw] = String(req.url).split(":");
    const host = hostRaw ?? "";
    const port = Number(portRaw);
    const route = decide(host, port);
    if (route === "reject") {
      metrics.rejected += 1;
      clientSocket.write(
        "HTTP/1.1 403 Forbidden\r\nProxy-Connection: close\r\n\r\n",
      );
      clientSocket.destroy();
      return;
    }

    const established = (upstream: Duplex, replay?: Buffer) => {
      clientSocket.write(
        `HTTP/1.1 200 Connection Established\r\nProxy-agent: stockkeeper-gateway\r\n\r\n`,
      );
      pipeBidirectional(clientSocket as unknown as Duplex, upstream);
      if (replay && replay.length) upstream.write(replay);
      if (head && head.length) upstream.write(head);
    };

    if (route === "direct") {
      metrics.directTotal += 1;
      directConnect(host, port)
        .then((up) => established(up))
        .catch(() => {
          clientSocket.write(
            "HTTP/1.1 502 Bad Gateway\r\nProxy-Connection: close\r\n\r\n",
          );
          clientSocket.destroy();
        });
      return;
    }

    void (async () => {
      const candidates = pool.pickForRequest(ATTEMPTS);
      for (const entry of candidates) {
        const started = Date.now();
        try {
          const up = await connectViaUpstream(
            splitAddr(entry.addr),
            host,
            port,
          );
          pool.markOk(entry.addr, Date.now() - started);
          metrics.poolOk += 1;
          const prepend = (up as unknown as { __prepend?: Duplex }).__prepend;
          established(prepend ?? up);
          return;
        } catch {
          pool.markFail(entry.addr);
          metrics.poolFail += 1;
        }
      }
      clientSocket.write(
        "HTTP/1.1 502 Bad Gateway\r\nProxy-Connection: close\r\n\r\n",
      );
      clientSocket.destroy();
    })();
  });

  return server;
}

export type { Upstream };
