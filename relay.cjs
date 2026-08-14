#!/usr/bin/env node
/**
 * relay.cjs — OpenCode Zen 免费模型本地中转 (zero-dep, Node 18+)
 *
 * 用法:
 *   node relay.cjs [--port 22122] [--force] [--log] [--dump <file>] [--usage <file>] [--help]
 *
 * 附带本地统计界面:
 *   GET /report      → 返回 usage-report.html
 *   GET /api/usage   → 返回 usage JSON 数组
 *   GET /api/health  → 返回 {app:"relaytally",...}
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { parseArgs } = require("node:util");
const { execSync, execFileSync } = require("child_process");

const UPSTREAM = "https://opencode.ai";
const UA = "opencode/1.15.0 ai-sdk/provider-utils/4.0.23 runtime/bun/1.3.13";
const VERSION = "1.2.0";
const WEB_PORT = 22123;
const START_TIME = Date.now();

function randHex(n) {
  let s = "";
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

function getDataDir() {
  const d =
    process.env.RELAYTALLY_DATA ||
    path.join(process.env.LOCALAPPDATA || os.homedir(), "RelayTally");
  try {
    fs.mkdirSync(d, { recursive: true });
  } catch (_) {}
  return d;
}

function killProcessOnPort(port) {
  let out = "";
  try {
    out = execSync(`netstat -ano -p TCP | findstr :${port}`, { encoding: "utf8" });
  } catch (_) {
    return false;
  }
  const pids = new Set();
  for (const line of out.split("\n")) {
    const cols = line.trim().split(/\s+/);
    if (!cols.includes("LISTENING")) continue;
    const pid = cols[cols.length - 1];
    if (pid && /^\d+$/.test(pid)) pids.add(pid);
  }
  let killed = false;
  for (const pid of pids) {
    try {
      execSync(`taskkill /F /PID ${pid}`, { encoding: "utf8", stdio: "ignore" });
      console.log(`cleaned old process on :${port} (PID ${pid})`);
      killed = true;
    } catch (_) {}
  }
  return killed;
}

function probePort(port) {
  return new Promise((resolve) => {
    const tryLegacy = () => {
      const r2 = http.get({ host: "127.0.0.1", port, path: "/api/usage", timeout: 800 }, (res2) => {
        let d2 = "";
        res2.on("data", (c) => (d2 += c));
        res2.on("end", () => {
          try {
            JSON.parse(d2);
            resolve("compatible"); // 旧版本无 /api/health,但 /api/usage 返回 JSON
          } catch (_) {
            resolve("incompatible");
          }
        });
      });
      r2.on("error", () => resolve("incompatible"));
      r2.on("timeout", () => {
        r2.destroy();
        resolve("incompatible");
      });
    };

    const req = http.get({ host: "127.0.0.1", port, path: "/api/health", timeout: 800 }, (res) => {
      let d = "";
      res.on("data", (c) => (d += c));
      res.on("end", () => {
        try {
          const j = JSON.parse(d);
          if (j && j.app === "relaytally") return resolve("compatible");
        } catch (_) {}
        tryLegacy();
      });
    });
    req.on("error", () => resolve("free"));
    req.on("timeout", () => {
      req.destroy();
      resolve("free");
    });
  });
}

function focusExistingWindow() {
  const selfPid = process.pid;
  const lines = [
    "$plist = Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*RelayTally*' -and $_.MainWindowHandle -ne 0 -and $_.Id -ne " +
      selfPid +
      " }",
    "$p = $plist | Select-Object -First 1",
    "if ($p) {",
    "  $t = Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool ShowWindowAsync(IntPtr h,int n); [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr h);' -Name RTWin -Namespace _ -PassThru",
    "  [void]$t::ShowWindowAsync($p.MainWindowHandle, 9)",
    "  [void]$t::SetForegroundWindow($p.MainWindowHandle)",
    "  Write-Host ('focused existing RelayTally window, PID ' + $p.Id)",
    "}",
  ];
  const ps = lines.join("\n");
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
  } catch (_) {}
}

async function main() {
  let values;
  try {
    const parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: false,
      options: {
        host: { type: "string", default: "127.0.0.1" },
        port: { type: "string", default: "22122" },
        log: { type: "boolean", default: false },
        force: { type: "boolean", default: false },
        dump: { type: "string", default: "" },
        usage: { type: "string", default: "" },
        help: { type: "boolean", default: false },
      },
    });
    values = parsed.values;
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }

  if (values.help) {
    console.log(
      "relay.cjs — OpenCode Zen 免费模型本地中转\n\n" +
        "  node relay.cjs [--port 22122] [--force] [--log] [--dump <file>] [--usage <file>] [--help]\n" +
        "  --force  强制清理占用端口的老进程后启动(干净重启)\n" +
        "  数据默认存于 %LOCALAPPDATA%\\RelayTally (环境变量 RELAYTALLY_DATA 可覆盖)"
    );
    process.exit(0);
  }

  const HOST = values.host;
  const PORT = parseInt(values.port, 10);
  const LOG = values.log;
  const dataDir = getDataDir();
  const DUMP = values.dump || path.join(dataDir, "dialogs.jsonl");
  const USAGE = values.usage || path.join(dataDir, "usage.jsonl");
  const SESSION = "ses_" + randHex(16);

  if (values.force) {
    killProcessOnPort(PORT);
  } else {
    const st = await probePort(PORT);
    if (st === "compatible") {
      console.log("RelayTally 已在运行,聚焦已有窗口并退出自身。");
      focusExistingWindow();
      process.exit(0);
    } else if (st === "incompatible") {
      console.error(`端口 ${PORT} 被非 RelayTally 进程占用,无法复用。`);
      console.error("请运行 start-relay-clean.bat 强制重启,或更换 --port。");
      process.exit(1);
    }
  }

  function recordUsage(acc, reqBody) {
    try {
      if (!acc.length) return;
      const txt = Buffer.concat(acc).toString("utf8");
      if (!txt) return;
      let usage = null,
        cost = null,
        model = null,
        stream = null;
      try {
        const j = JSON.parse(txt);
        usage = j.usage || null;
        cost = j.cost ?? null;
        model = j.model || null;
        stream = false;
      } catch (_) {}
      if (!usage) {
        try {
          let lastUsage = null;
          for (const line of txt.split("\n")) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") continue;
            const c = JSON.parse(payload);
            if (c.usage) {
              lastUsage = c.usage;
              stream = true;
            }
            if (!model && c.model) model = c.model;
          }
          usage = lastUsage;
        } catch (_) {}
      }
      if (!model) {
        try {
          model = JSON.parse(reqBody).model || null;
        } catch (_) {}
      }
      if (!usage && cost === null) return;
      const rec = { t: new Date().toISOString(), model, stream };
      if (usage) {
        rec.prompt_tokens = usage.prompt_tokens;
        rec.completion_tokens = usage.completion_tokens;
        rec.total_tokens = usage.total_tokens;
        rec.cached_tokens =
          (usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens) || 0;
        rec.reasoning_tokens =
          (usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens) || 0;
      }
      if (cost !== null && cost !== undefined) rec.cost = cost;
      fs.appendFileSync(USAGE, JSON.stringify(rec) + "\n");
    } catch (_) {}
  }

  function usageFile() {
    return USAGE;
  }

  function serveReport(res) {
    const f = path.join(__dirname, "usage-report.html");
    fs.readFile(f, "utf8", (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("usage-report.html 不存在,请先运行: node usage-report.cjs");
        return;
      }
      const snapUrl = "file:///" + f.replace(/\\/g, "/");
      data = data.replace("__SNAPSHOT_FILE__", () => snapUrl);
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(data);
    });
  }

  function serveUsage(res) {
    const f = usageFile();
    const arr = [];
    try {
      if (fs.existsSync(f)) {
        for (const ln of fs.readFileSync(f, "utf8").split("\n")) {
          if (!ln.trim()) continue;
          try {
            arr.push(JSON.parse(ln));
          } catch (_) {}
        }
      }
    } catch (_) {}
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(arr));
  }

  function serveHealth(res) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        app: "relaytally",
        version: VERSION,
        host: HOST,
        port: PORT,
        dataDir,
        startTime: new Date(START_TIME).toISOString(),
        pid: process.pid,
      })
    );
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const body = Buffer.concat(chunks).toString("utf8");

      if (DUMP) {
      try {
        const rec = { t: new Date().toISOString(), method: req.method, url: req.url };
        try {
          rec.body = JSON.parse(body);
        } catch (_) {
          rec.body = body;
        }
        fs.appendFileSync(DUMP, JSON.stringify(rec) + "\n");
        try {
            const all = fs.readFileSync(DUMP, "utf8").split("\n").filter(Boolean);
            if (all.length > 100)
              fs.writeFileSync(DUMP, all.slice(-100).join("\n") + "\n", "utf8");
          } catch (_) {}
        } catch (_) {}
      }

      const fwd = {};
      if (req.headers["content-type"]) fwd["Content-Type"] = req.headers["content-type"];
      fwd["Authorization"] = "Bearer public";
      fwd["User-Agent"] = UA;
      fwd["x-opencode-client"] = "cli";
      fwd["x-opencode-project"] = "global";
      fwd["x-opencode-request"] = "msg_" + randHex(16);
      fwd["x-opencode-session"] = SESSION;

      if (LOG) console.log(`-> ${req.method} ${req.url}`);

      try {
        const r = await fetch(UPSTREAM + req.url, {
          method: req.method,
          headers: fwd,
          body: body || undefined,
        });

        const out = {};
        r.headers.forEach((v, k) => {
          const lk = k.toLowerCase();
          if (["content-encoding", "transfer-encoding", "connection"].includes(lk)) return;
          out[k] = v;
        });
        res.writeHead(r.status, out);

        const reader = r.body.getReader();
        const acc = [];
        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (USAGE) acc.push(value);
            res.write(Buffer.from(value));
          }
          res.end();
          if (USAGE) recordUsage(acc, body);
        };
        pump().catch(() => {
          try {
            res.end();
          } catch (_) {}
        });
        if (LOG) console.log(`<- ${r.status} ${req.url}`);
      } catch (e) {
        try {
          res.writeHead(502, { "Content-Type": "text/plain" });
          res.end("relay error: " + (e && e.message ? e.message : String(e)));
        } catch (_) {}
        if (LOG) console.log(`<- 502 (${e && e.message}) ${req.url}`);
      }
    });
    req.on("error", () => {});
  });

  const webServer = http.createServer((req, res) => {
    const u = req.url || "/";
    if (u === "/" || u === "/report" || u === "/report/") {
      serveReport(res);
    } else if (u === "/api/usage" || u.startsWith("/api/usage?")) {
      serveUsage(res);
    } else if (u === "/api/health" || u.startsWith("/api/health?")) {
      serveHealth(res);
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    }
  });

  let attempts = 0;
  const MAX_ATTEMPTS = 10;
  const tryListen = () => {
    server.listen(PORT, HOST, () => {
      console.log(
        `relay listening on http://${HOST}:${PORT} -> ${UPSTREAM} (OpenCode Zen free)` +
          (LOG ? " [log on]" : "") +
          `\n  data: ${dataDir}` +
          `\n  web: http://${HOST}:${WEB_PORT}/`
      );
      webServer.listen(WEB_PORT, HOST, () => {});
    });
  };
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE" && attempts < MAX_ATTEMPTS) {
      attempts++;
      console.log(`port ${PORT} busy, retrying (${attempts}/${MAX_ATTEMPTS})...`);
      setTimeout(tryListen, 500);
    } else {
      console.error("listen error:", err.message);
      process.exit(1);
    }
  });
  tryListen();
}

main();
