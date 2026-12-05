// Candidate probing: a proxy enters the serving pool ONLY after it delivered
// a real, full krepika search page through its CONNECT tunnel. Anything less
// (TCP open, CONNECT 200, TLS handshake) is not proof of usefulness.
// Requests mimic a browsing user: coherent browser profile + rotating real
// queries, never the same scripted URL.

import net from "node:net";
import { PassThrough, type Duplex } from "node:stream";
import tls from "node:tls";
import { buildProfile, pickQuery } from "@workspace/request-profiles";

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  stage: "connect" | "connect-head" | "tls" | "http" | "body";
  detail?: string;
}

export interface ProbeOptions {
  proxyAddr: string;
  host: string; // e.g. www.krepika.ru
  timeoutMs?: number;
  rng?: () => number;
  minBodyBytes?: number;
}

const DEFAULT_TIMEOUT = 9_000;
const MIN_BODY = 15_000; // a real search page is ~90 KB; stubs/interstitials are tiny

function buildConnectHead(host: string): string {
  return `CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}\r\n\r\n`;
}

export function probeProxyCandidate(opts: ProbeOptions): Promise<ProbeResult> {
  const { proxyAddr, host } = opts;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const minBody = opts.minBodyBytes ?? MIN_BODY;
  const rng = opts.rng ?? Math.random;
  const profile = buildProfile(rng);
  const query = encodeURIComponent(pickQuery(rng));

  return new Promise((resolve) => {
    const started = Date.now();
    const finish = (r: Omit<ProbeResult, "latencyMs">) =>
      resolve({ ...r, latencyMs: Date.now() - started });

    const [proxyHost, proxyPort] = proxyAddr.split(":");
    const sock = net.connect({
      host: proxyHost,
      port: Number(proxyPort),
      timeout: timeoutMs,
    });
    let settled = false;
    const done = (r: Omit<ProbeResult, "latencyMs">) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      sock.destroy();
      finish(r);
    };
    const deadline = setTimeout(
      () => done({ ok: false, stage: "connect", detail: "deadline" }),
      timeoutMs + 2_000,
    );

    sock.on("error", (e) =>
      done({
        ok: false,
        stage: "connect",
        detail: (e as NodeJS.ErrnoException).code ?? "error",
      }),
    );
    sock.on("timeout", () =>
      done({ ok: false, stage: "connect", detail: "sock-timeout" }),
    );
    sock.on("connect", () => {
      sock.write(buildConnectHead(host));
    });

    let head = "";
    const onHead = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) return;
      if (
        !head.slice(0, end).startsWith("HTTP/1.1 200") &&
        !head.slice(0, end).startsWith("HTTP/1.0 200")
      ) {
        return done({
          ok: false,
          stage: "connect-head",
          detail: head.slice(0, end).split("\r\n")[0],
        });
      }
      sock.removeListener("data", onHead);
      stageTls(head.slice(end + 4)); // rare: TLS records pipelined after 200
    };
    sock.on("data", onHead);

    const stageTls = (leftover?: string) => {
      // Bytes already delivered after the CONNECT 200 belong to the TLS
      // stream: re-feed them ahead of the socket or the handshake stalls.
      let source: Duplex = sock;
      if (leftover && leftover.length) {
        const prepend = new PassThrough();
        prepend.write(Buffer.from(leftover, "latin1"));
        sock.pipe(prepend);
        source = prepend;
      }
      const t = tls.connect({
        socket: source,
        servername: host,
        ALPNProtocols: ["http/1.1"],
      });
      t.setTimeout(timeoutMs, () =>
        done({ ok: false, stage: "tls", detail: "tls-timeout" }),
      );
      t.on("error", (e) =>
        done({
          ok: false,
          stage: "tls",
          detail: (e as NodeJS.ErrnoException).code ?? "tls",
        }),
      );
      t.on("secureConnect", () => {
        const headers = profile.headers("navigate");
        const lines = Object.entries({
          ...headers,
          Host: host,
          Connection: "close",
        }).map(([k, v]) => `${k}: ${v}`);
        t.write(
          `GET /search/?query=${query} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`,
        );
      });
      let body = "";
      let status = 0;
      t.on("data", (d) => {
        body += d.toString("latin1");
        if (!status && body.length > 15) {
          const m = body.match(/^HTTP\/1\.[01] (\d{3})/);
          if (!m) return;
          status = Number(m[1]);
        }
        if (status >= 400) {
          return done({ ok: false, stage: "http", detail: `HTTP ${status}` });
        }
        if (status === 200 && body.length >= minBody) {
          done({ ok: true, stage: "body" });
        }
      });
      t.on("end", () => {
        if (status === 200 && body.length >= minBody)
          return done({ ok: true, stage: "body" });
        done({
          ok: false,
          stage: "body",
          detail: `short body ${body.length}B status ${status}`,
        });
      });
    };
  });
}
