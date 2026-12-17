import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Test helper: a throwaway local Postgres (initdb into a temp dir, random
 * port, trust auth). Returns null when no Postgres server binaries are
 * installed, so DB-backed tests can skip instead of fail. Never connects to
 * any real database.
 */
const IS_WIN = process.platform === "win32";
const INITDB = IS_WIN ? "initdb.exe" : "initdb";

function findBinDir(): string | null {
  const roots = IS_WIN
    ? [path.join(process.env.ProgramFiles || "C:\\Program Files", "PostgreSQL")]
    : ["/usr/lib/postgresql", "/opt/homebrew/opt/postgresql@17/bin"];
  const found: string[] = [];
  for (const r of roots) {
    if (r.endsWith("/bin") && fs.existsSync(path.join(r, INITDB))) found.push(r);
    else if (fs.existsSync(r) && fs.statSync(r).isDirectory()) {
      for (const v of fs.readdirSync(r).sort().reverse()) {
        const b = path.join(r, v, "bin");
        if (fs.existsSync(path.join(b, INITDB))) found.push(b);
      }
    }
  }
  const onPath = spawnSync(IS_WIN ? "where" : "which", ["initdb"]);
  if (onPath.status === 0) {
    const first = String(onPath.stdout).split(/\r?\n/)[0]?.trim();
    if (first) found.push(path.dirname(first));
  }
  return found[0] ?? null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

export type ScratchPg = { url: string; stop: () => void };

export async function startScratchPg(): Promise<ScratchPg | null> {
  const bin = findBinDir();
  if (!bin) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amc-scratch-pg-"));
  const port = await freePort();
  try {
    execFileSync(path.join(bin, "initdb"), ["-D", dir, "-U", "postgres", "-A", "trust"], {
      stdio: "ignore",
    });
    execFileSync(
      path.join(bin, "pg_ctl"),
      [
        "-D",
        dir,
        "-o",
        // no unix socket dir on Windows (TCP only)
        IS_WIN ? `-p ${port} -c listen_addresses=127.0.0.1` : `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1`,
        "-l",
        path.join(dir, "log"),
        "-w",
        "start",
      ],
      { stdio: "ignore" },
    );
  } catch {
    fs.rmSync(dir, { recursive: true, force: true });
    return null;
  }
  return {
    url: `postgres://postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
    stop() {
      try {
        execFileSync(path.join(bin, "pg_ctl"), ["-D", dir, "-m", "immediate", "stop"], {
          stdio: "ignore",
        });
      } catch {
        // already stopped
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
