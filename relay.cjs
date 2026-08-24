#!/usr/bin/env node
/**
 * relay.cjs — OpenCode Zen 免费模型本地中转 (zero-dep, Node 18+)
 *
 * 作用(依据 api-key/结论.txt):
 *   任何打到本端口的流量,都视为 OpenCode Zen 免费模型请求。
 *   代理替客户端补上 Zen 免费通道必需的认证头,再转发到 Zen,流式回传响应。
 *
 * 必需的请求头(结论.txt):
 *   Authorization: Bearer public
 *   User-Agent: opencode/1.15.0 ai-sdk/provider-utils/4.0.23 runtime/bun/1.3.13
 *   x-opencode-client: cli
 *   x-opencode-project: global
 *   x-opencode-request: msg_<随机数>   (每次请求新生成)
 *   x-opencode-session: ses_<随机数>   (进程级稳定)
 *
 * 默认端口 22122。
 *
 * 数据共享(多实例/多项目共用同一套数据):
 *   统计与抓包文件默认写在公共目录:
 *     %LOCALAPPDATA%\RelayTally\   (可用环境变量 RELAYTALLY_DATA 覆盖)
 *   这样即使本机多处放了 RelayTally 程序副本,也只跑一个服务、共享同一份 usage/dialogs。
 *
 * 启动策略(避免误杀):
 *   普通启动  → 先探测 22122 是否已有 RelayTally 同源服务:
 *                · 有   → 聚焦已有窗口并退出自身(不重复起服务)
 *                · 无   → 正常启动
 *                · 被非 RelayTally 进程占用 → 报错退出(不杀别人)
 *   强制启动(--force, 供 start-relay-clean.bat 使用) → 先清理占用端口的老进程再启动。
 *
 * 用法:
 *   node relay.cjs                          # 默认监听 127.0.0.1:22122,数据存公共目录
 *   node relay.cjs --port 8788              # 换端口
 *   node relay.cjs --force                  # 强制清理老进程后启动(干净重启)
 *   node relay.cjs --log                    # 打印每个请求/响应一行
 *   node relay.cjs --dump <file>            # 抓包写入指定文件(默认 <数据目录>/dialogs.jsonl)
 *   node relay.cjs --usage <file>           # 用量写入指定文件(默认 <数据目录>/usage.jsonl)
 *   node relay.cjs --help                   # 帮助
 *
 * 附带本地统计界面(不影响代理):
 *   GET /api/usage   → 返回 usage 文件解析后的 JSON 数组
 *   GET /api/health  → 返回 {app:"relaytally",...} 供启动探测同源
 *
 * 注意:token 统计依赖 Zen 响应里的 usage 字段(免费模型 cost 恒为 "0")。
 *   非流式请求 → 响应整体 JSON 里的 usage;流式请求 → 需客户端带 stream_options.include_usage,
 *   此时流末尾 chunk 带 usage。relay 对两种都解析。
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { parseArgs } = require("node:util");
const { execSync, execFileSync } = require("child_process");

const UPSTREAM = "https://opencode.ai";
// patch(ua-auto): UA 不再写死,运行期自动跟进最新版(见下方 ua-auto 区块)
const DEFAULT_UA = "opencode/1.15.0 ai-sdk/provider-utils/4.0.23 runtime/bun/1.3.13";
let UA = DEFAULT_UA;
const VERSION = "1.5.0";
// web 统计界面固定端口,不跟主端口变化(所有实例共用主实例的界面);
// RELAYTALLY_WEB_PORT 仅用于临时测试时隔离端口,正常使用无需设置
const WEB_PORT = parseInt(process.env.RELAYTALLY_WEB_PORT || "22123", 10);
const START_TIME = Date.now();

  // --- 模型名称映射: upstream /v1/models 只返回 id，没有 name ---
  const MODEL_NAMES = {
    "deepseek-v4-flash-free": "DeepSeek V4 Flash",
    "x-preview-f-free": "Ox Alpha Free",
    "muse-spark-1.2-contributor-free": "Muse Spark 1.2 Contributor",
    "mimo-v2.5-free": "MiMo V2.5",
    "hy3-free": "HY3",
    "nemotron-3-ultra-free": "Nemotron 3 Ultra",
    "nemotron-3.5-lightning-free": "Nemotron 3.5 Lightning",
    "laguna-s-2.1-free": "Laguna S 2.1",
    "deepseek-v4-flash": "DeepSeek V4 Flash",
    "deepseek-v4-pro": "DeepSeek V4 Pro",
    "claude-opus-4": "Claude Opus 4",
    "claude-opus-4-5": "Claude Opus 4.5",
    "claude-opus-4-6": "Claude Opus 4.6",
    "claude-opus-4-7": "Claude Opus 4.7",
    "claude-opus-4-8": "Claude Opus 4.8",
    "claude-opus-5": "Claude Opus 5",
    "claude-fable-5": "Claude Fable 5",
    "claude-sonnet-4": "Claude Sonnet 4",
    "claude-sonnet-4-5": "Claude Sonnet 4.5",
    "claude-sonnet-4-6": "Claude Sonnet 4.6",
    "claude-sonnet-5": "Claude Sonnet 5",
    "claude-haiku-4-5": "Claude Haiku 4.5",
    "gpt-5.4": "GPT-5.4",
    "gpt-5.4-pro": "GPT-5.4 Pro",
    "gpt-5.5": "GPT-5.5",
    "gpt-5.5-pro": "GPT-5.5 Pro",
    "gpt-5.6-sol": "GPT-5.6 Sol",
    "gpt-5.6-terra": "GPT-5.6 Terra",
    "gpt-5.6-luna": "GPT-5.6 Luna",
    "gemini-3-flash": "Gemini 3 Flash",
    "gemini-3.1-pro": "Gemini 3.1 Pro",
    "gemini-3.5-flash": "Gemini 3.5 Flash",
    "gemini-3.5-flash-lite": "Gemini 3.5 Flash Lite",
    "gemini-3.6-flash": "Gemini 3.6 Flash",
    "gemini-3.7-flash": "Gemini 3.7 Flash",
  };

  /** 从 upstream 拉取全部模型列表，过滤出 free 模型，注入 name */
  async function fetchFreeModels() {
    try {
      const fwd = {};
      fwd["Authorization"] = "Bearer public";
      fwd["User-Agent"] = UA;
      fwd["x-opencode-client"] = "cli";
      fwd["x-opencode-project"] = "global";
      const r = await fetch(UPSTREAM + "/zen/v1/models", { headers: fwd });
      if (!r.ok) return { error: "upstream " + r.status, models: [] };
      const json = await r.json();
      const all = Array.isArray(json.data) ? json.data : [];
      const free = all.filter(m => m.id && m.id.endsWith("-free"));
      const models = free.map(m => ({
        id: m.id,
        name: MODEL_NAMES[m.id] || m.id.replace(/-free$/, "").replace(/-/g, " "),
        object: m.object || "model",
        owned_by: m.owned_by || "opencode",
        is_free: true,
      }));
      return { models, total: all.length, fetched_at: new Date().toISOString() };
    } catch (e) {
      return { error: e.message, models: [] };
    }
  }

  /** GET /free-models */
  async function serveFreeModels(req, res) {
    try {
      const data = await fetchFreeModels();
      if (res.headersSent) return;
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data, null, 2));
    } catch (e) {
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    }
  }

// --- 实时日志环形缓冲区（保留最近 200 条，写入时自动加时间戳） ---
const LOG_RING = [];
const LOG_RING_MAX = 200;
function pushLog(level, msg, extra) {
  const entry = { t: new Date().toISOString(), level, msg, pid: process.pid, ...(extra || {}) };
  LOG_RING.push(entry);
  if (LOG_RING.length > LOG_RING_MAX) LOG_RING.shift();
}

/**
 * patch(id-format): 与 opencode 原生 id 同构,统一 msg_/ses_ 格式。
 * 实测样例(抓包 opencode/1.18.19):
 *   msg_02d241fe8001PipG9Xrzo4VOl1
 *   ses_fd2dbe04affeO0p7i7s1lmEDVN
 * 结构: <prefix>_ + 12位小写hex + 14位大小写混合字母数字,共26字符。
 */
function zenId(prefix) {
  let ts = Date.now().toString(16);
  while (ts.length < 12) ts = "0" + ts;
  ts = ts.slice(-12);
  const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let r = "";
  for (let i = 0; i < 14; i++) r += ABC[Math.floor(Math.random() * ABC.length)];
  return prefix + "_" + ts + r;
}

// --- patch(ua-auto): 运行期自动跟进最新 opencode UA ---
// 主路径(全自动,无需任何流量经过 RT),各片段来源:
//   opencode/<ver>     ← https://registry.npmjs.org/opencode-ai/latest  (.version)
//   ai-sdk 尾缀         ← 两步解析链:
//     a) https://api.github.com/repos/anomalyco/opencode/contents/
//        packages/opencode/package.json?ref=v<ver>
//        取 dependencies["@ai-sdk/openai-compatible"] 版本
//     b) https://api.github.com/repos/anomalyco/opencode/contents/
//        bun.lock?ref=v<ver>
//        找 "@ai-sdk/openai-compatible@<oc版本>" 条目里实际依赖的
//        @ai-sdk/provider-utils 精确版本(monorepo 存在多个版本,以此链定准)
//   runtime/bun/<ver>  ← https://api.github.com/repos/anomalyco/opencode/contents/
//        package.json?ref=v<ver> 的 packageManager 字段("bun@x.y.z")
//   (CI 构建 CLI 时即用该 bun 版本:.github/actions/setup-bun 从 packageManager 取值)
//   注:走 api.github.com contents API(raw 模式),不走 raw.githubusercontent.com
//      (后者在部分网络环境不可达);tag 缺失时退回 dev 分支;GitHub 全挂时退回
//      仅 npm 更新版本号段(尾缀沿用缓存)。
// 辅助路径(嗅探,基本不用,也不建议主动依赖):
//   过路流量嗅探——opencode 本身直连不经过 RT,正常情况下永远不会触发;
//   仅当确有真实 opencode 流量经过 RT 时顺带校准缓存,不作为功能承诺。
// 结果缓存于 <数据目录>/ua-cache.json,启动恢复,每小时刷新一次(RT 运行期间)。
const UA_RE = /^opencode\/\d+\.\d+\.\d+ ai-sdk\/provider-utils\/[\d.]+ runtime\/bun\/[\d.]+$/;
const GH_RAW = "https://api.github.com/repos/anomalyco/opencode/contents/";
let uaFull = false; // 当前 UA 是否由完整推导(npm+github/嗅探)得出

function uaCacheFile() {
  return path.join(getDataDir(), "ua-cache.json");
}
function loadUaCache() {
  try {
    const j = JSON.parse(fs.readFileSync(uaCacheFile(), "utf8"));
    if (j && typeof j.ua === "string" && UA_RE.test(j.ua)) {
      UA = j.ua;
      uaFull = j.source !== "npm"; // npm 兜底拼装的尾缀不可信,视为不完整
      console.log("ua restored from cache:", j.ua);
    }
  } catch (_) {}
}
function saveUaCache(source) {
  try {
    fs.writeFileSync(
      uaCacheFile(),
      JSON.stringify({ ua: UA, source, updated_at: new Date().toISOString() }, null, 2) + "\n",
      "utf8"
    );
  } catch (_) {}
}
function adoptUa(ua, source) {
  ua = String(ua || "");
  if (!UA_RE.test(ua) || ua === UA) return false;
  const old = UA;
  UA = ua;
  uaFull = !/^npm$/.test(source);
  saveUaCache(source);
  const msg = `ua updated (${source}): ${old} -> ${ua}`;
  console.log(msg);
  pushLog("cfg", msg);
  return true;
}

async function fetchText(url, timeoutMs) {
  try {
    const r = await fetch(url, {
      headers: { Accept: "application/vnd.github.raw", "User-Agent": "RelayTally/" + VERSION },
      signal: AbortSignal.timeout(timeoutMs || 15000),
    });
    if (!r.ok) return null;
    return await r.text();
  } catch (_) {
    return null;
  }
}

/** 从 bun.lock 文本解析 openai-compatible@ocVer 实际依赖的 provider-utils 精确版本 */
function providerUtilsFromLock(lockText, ocVer) {
  const i = lockText.indexOf(`"@ai-sdk/openai-compatible@${ocVer}", ""`);
  if (i < 0) return null;
  const m = lockText.slice(i, i + 400).match(/@ai-sdk\/provider-utils":\s*"([\d.]+)"/);
  return m ? m[1] : null;
}

/** 主路径:npm 版本号 + GitHub 源文件(tag v<ver>,退回 dev)解析完整 UA */
async function scanNpm() {
  try {
    // ① 版本号段
    const meta = await fetchText("https://registry.npmjs.org/opencode-ai/latest");
    let ver = null;
    try { ver = JSON.parse(meta).version; } catch (_) {}
    if (!ver || typeof ver !== "string") return;

    // 版本没变且当前 UA 已是完整推导 → 无需动用 GitHub 配额
    if (UA.startsWith("opencode/" + ver + " ") && uaFull) return;

    // ②③ 尾缀三源:packages/opencode/package.json + 根 package.json + bun.lock
    for (const ref of ["v" + ver, "dev"]) {
      const q = "?ref=" + ref;
      const pkgJson = await fetchText(GH_RAW + "packages/opencode/package.json" + q);
      const rootPkg = await fetchText(GH_RAW + "package.json" + q);
      const lock = await fetchText(GH_RAW + "bun.lock" + q);
      if (!pkgJson || !rootPkg || !lock) continue;
      let oc = null, bunV = null;
      try {
        oc = JSON.parse(pkgJson).dependencies["@ai-sdk/openai-compatible"];
        bunV = (JSON.parse(rootPkg).packageManager || "").match(/bun@([\d.]+)/);
        bunV = bunV ? bunV[1] : null;
      } catch (_) {}
      const pu = oc ? providerUtilsFromLock(lock, oc) : null;
      if (pu && bunV) {
        adoptUa(`opencode/${ver} ai-sdk/provider-utils/${pu} runtime/bun/${bunV}`, `npm+github(${ref})`);
        return;
      }
    }

    // 源解析全失败 → 至少更新版本号段(尾缀沿用当前缓存)
    const parts = UA.match(/^opencode\/\d+\.\d+\.\d+ (ai-sdk\/provider-utils\/[\d.]+ runtime\/bun\/[\d.]+)$/);
    const tail = parts ? parts[1] : DEFAULT_UA.slice(DEFAULT_UA.indexOf(" ") + 1);
    adoptUa(`opencode/${ver} ${tail}`, "npm");
  } catch (_) {}
}

async function refreshUa() {
  try {
    await scanNpm();
  } catch (_) {}
}

/**
 * 公共数据目录:本机所有 RelayTally 实例共享同一份 usage/dialogs。
 * 可用 RELAYTALLY_DATA 环境变量覆盖(便于自定义位置)。
 */
function getDataDir() {
  const d =
    process.env.RELAYTALLY_DATA ||
    path.join(process.env.LOCALAPPDATA || os.homedir(), "RelayTally");
  try {
    fs.mkdirSync(d, { recursive: true });
  } catch (_) {
    /* 创建失败不阻断,后续写盘会报错提示 */
  }
  return d;
}

/**
 * 清理占用指定端口的进程(Windows)。仅匹配 LISTENING 状态,不误伤已建立的连接。
 * 返回是否清理了至少一个进程。--force 路径使用。
 */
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
    } catch (_) {
      /* 可能已退出,忽略 */
    }
  }
  return killed;
}

/**
 * 探测端口是否已有 RelayTally 同源服务。
 * 返回: "free" | "compatible" | "incompatible"
 *   free         → 端口无人监听
 *   compatible   → 返回了 RelayTally 的健康/用量响应
 *   incompatible → 端口被占用但不是 RelayTally(响应非预期)
 */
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
        } catch (_) {
          /* 落到 legacy 探测 */
        }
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

/**
 * 把已有 RelayTally 窗口(标题含 "RelayTally")带到前台。
 * 排除自身 PID。依赖 Windows user32,尽力而为(best-effort)。
 */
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
  } catch (_) {
    /* 聚焦失败不阻断 */
  }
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
        clash: { type: "string", default: "" },
        "no-web": { type: "boolean", default: false },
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
        "  node relay.cjs [--port 22122] [--clash <url>] [--force] [--log] [--dump <file>] [--usage <file>] [--help]\n" +
        "  --force  强制清理占用端口的老进程后启动(干净重启)\n" +
        "  --clash <url>  出站经 Clash/HTTP 代理转发(如 http://127.0.0.1:7897),用于地区锁定模型;\n" +
        "           多实例时建议配 --port 22124,统计界面自动用 22125\n" +
        "  数据默认存于 %LOCALAPPDATA%\\RelayTally (环境变量 RELAYTALLY_DATA 可覆盖,多实例共享)"
    );
    process.exit(0);
  }

  const HOST = values.host;
  const PORT = parseInt(values.port, 10);
  // WEB_PORT 固定 22123,所有实例共享同一个 web 界面

  // --clash <url>:本实例所有出站经 Clash(或任意 HTTP 代理)转发。
  // 用于地区锁定模型(如 muse-spark-1.2-contributor-free):直连会被上游
  // RegionError 拒绝,经 Clash 出口即可正常访问。
  // 实现:undici ProxyAgent 按请求挂 dispatcher。注意不能靠运行时设置
  // NODE_USE_ENV_PROXY 环境变量——内置 fetch 的全局调度器在进程引导时
  // 就已定型,事后改环境变量无效(实测 403 教训)。
  let clashDispatcher = null;
  if (values.clash) {
    const clashUrl = values.clash.trim();
    try {
      const { ProxyAgent } = require("undici");
      clashDispatcher = new ProxyAgent(clashUrl);
      console.log(`clash channel on: outbound via ${clashUrl}`);
    } catch (e) {
      console.error(`--clash 需要 undici 依赖:请在本目录执行 npm i undici (${e.message})`);
      process.exit(1);
    }
  }
  const LOG = values.log;
  const dataDir = getDataDir();
  // 不显式传 --dump/--usage 时,落到公共数据目录(多实例共享)
  const DUMP = values.dump || path.join(dataDir, "dialogs.jsonl");
  const USAGE = values.usage || path.join(dataDir, "usage.jsonl");
  // finish-fix 配置:按模型粒度控制是否启用 SSE 结尾帧补发
  const FINISH_FIX_CONFIG = path.join(dataDir, "finish-fix.json");
  // 初始化配置文件(仅当文件不存在时创建默认空配置)
  if (!fs.existsSync(FINISH_FIX_CONFIG)) {
    try { fs.writeFileSync(FINISH_FIX_CONFIG, JSON.stringify({ enabled_models: [] }, null, 2) + "\n", "utf8"); } catch (_) {}
  }
  function loadFinishFixConfig() {
    try {
      if (fs.existsSync(FINISH_FIX_CONFIG)) {
        return JSON.parse(fs.readFileSync(FINISH_FIX_CONFIG, "utf8"));
      }
    } catch (_) {}
    return { enabled_models: [] };
  }

  // --- patch(seen-models): 自动记录有过请求的模型(内存集合),供配置页列表选择 ---
  // 播种来源:usage.jsonl 全量历史 + dialogs.jsonl 尾部 512KB(文件大只取尾部);
  // 之后由代理请求实时追加。仅存内存,重启后重新播种。
  const SEEN_MODELS = new Set();
  let seenSeeded = false;
  function seedSeenModels() {
    if (seenSeeded) return;
    seenSeeded = true;
    try {
      if (fs.existsSync(USAGE)) {
        for (const ln of fs.readFileSync(USAGE, "utf8").split("\n")) {
          try {
            const j = JSON.parse(ln);
            if (j && j.model) SEEN_MODELS.add(j.model);
          } catch (_) {}
        }
      }
    } catch (_) {}
    try {
      if (fs.existsSync(DUMP)) {
        const st = fs.statSync(DUMP);
        const len = Math.min(512 * 1024, st.size);
        const buf = Buffer.alloc(len);
        const fd = fs.openSync(DUMP, "r");
        fs.readSync(fd, buf, 0, len, st.size - len);
        fs.closeSync(fd);
        for (const m of buf.toString("utf8").matchAll(/"model"\s*:\s*"([^"]+)"/g)) SEEN_MODELS.add(m[1]);
      }
    } catch (_) {}
  }
  function recordSeenModel(model) {
    if (typeof model === "string" && model) SEEN_MODELS.add(model);
  }
  function serveSeenModels(res) {
    seedSeenModels();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ models: [...SEEN_MODELS].sort() }));
  }
  // 进程级稳定 session；每个请求单独生成 request(patch(id-format): 与 opencode 同构)
  const SESSION = zenId("ses");

  // patch(ua-auto): 启动恢复缓存 → 立即刷新一次 → 之后每小时刷新(RT 运行期间)
  loadUaCache();
  refreshUa();
  setInterval(refreshUa, 60 * 60 * 1000);

  // 启动策略:--force 清场;否则探测同源复用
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
    // st === "free" → 继续正常启动
  }

  /**
   * --usage:从响应体里解析 token 消耗并追加写入 JSONL。
   * 非流式:整体 JSON 的 usage/cost 字段;流式:SSE 流末尾带 usage 的 chunk。
   * 解析失败或无 usage 时静默跳过,不阻断转发。
   */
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
      } catch (_) {
        /* 非整体 JSON,可能为 SSE */
      }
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
        } catch (_) {
          /* 无法解析则放弃 */
        }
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
    } catch (_) {
      /* 统计失败不阻断 */
    }
  }

  /**
   * 报告服务(本地统计界面,GET 专用,不参与代理):
   *   GET /api/usage   → 返回 usage 文件的 JSON 数组
   *   GET /api/health  → 返回 RelayTally 身份(供启动探测同源)
   */
  function usageFile() {
    return USAGE;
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
          } catch (_) {
            /* 坏行跳过 */
          }
        }
      }
    } catch (_) {
      /* 读失败返回空数组 */
    }
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(arr));
  }

  function serveHealth(res) {
    const ffConfig = loadFinishFixConfig();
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
        finishFix: { enabled_models: ffConfig.enabled_models, configUrl: "/finish-fix" },
        liveLogUrl: "/live-log",
      })
    );
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const body = Buffer.concat(chunks).toString("utf8");

      // patch(ua-auto): 嗅探过路真实 opencode 客户端的 UA,发现新版本立即采用并缓存
      try {
        const h = req.headers["user-agent"];
        if (h && h !== UA) adoptUa(String(h), "sniff");
      } catch (_) {}

      // patch(seen-models): 记录有请求的模型,供配置页下拉列表选择
      let reqModel = null;
      try {
        if (req.url.includes("/chat/completions")) {
          const parsed = JSON.parse(body);
          if (parsed && parsed.model) { recordSeenModel(parsed.model); reqModel = parsed.model; }
        }
      } catch (_) {}

      // patch(finish-fix): 仅对配置中启用的模型 + 流式对话请求启用结尾结算帧补发
      // 默认不给任何模型启用；需在 22123 控制台或手动编辑 finish-fix.json 配置
      let sseFix = false;
      try {
        if (req.url.includes("/chat/completions")) {
          const parsed = JSON.parse(body);
          if (parsed.stream === true && parsed.model) {
            const ffConfig = loadFinishFixConfig();
            sseFix = Array.isArray(ffConfig.enabled_models) && ffConfig.enabled_models.includes(parsed.model);
          }
        }
      } catch (_) {}

      // --dump:把每次请求的完整体追加写入 JSONL 文件(可任选抓取查看提示词/对话数组)
      if (DUMP) {
        try {
          const rec = { t: new Date().toISOString(), method: req.method, url: req.url };
          try {
            rec.body = JSON.parse(body);
          } catch (_) {
            rec.body = body;
          }
          fs.appendFileSync(DUMP, JSON.stringify(rec) + "\n");
          // 自动轮转:超过100行只保留最新100行
          try {
            const all = fs.readFileSync(DUMP, "utf8").split("\n").filter(Boolean);
            if (all.length > 100)
              fs.writeFileSync(DUMP, all.slice(-100).join("\n") + "\n", "utf8");
          } catch (_) {}
        } catch (_) {
          /* 写盘失败不阻断转发 */
        }
      }

      // 出向头:保留客户端 Content-Type,其余一律覆盖为 Zen 免费通道所需
      const fwd = {};
      if (req.headers["content-type"]) fwd["Content-Type"] = req.headers["content-type"];
      fwd["Authorization"] = "Bearer public";
      fwd["User-Agent"] = UA;
      fwd["x-opencode-client"] = "cli";
      fwd["x-opencode-project"] = "global";
      fwd["x-opencode-request"] = zenId("msg");
      fwd["x-opencode-session"] = SESSION;

      // patch(keepalive): 判断是否为流式请求,流式请求在上游等待期间发送 SSE 保活帧
      let isStreamRequest = false;
      try {
        const parsed = JSON.parse(body);
        isStreamRequest = parsed.stream === true;
      } catch (_) {}

      if (LOG) pushLog("req", `${req.method} ${req.url}`, { model: reqModel });

      try {
        // clash 模式用 undici.fetch(支持 dispatcher),直连模式用内置 fetch
        const doFetch = clashDispatcher ? require("undici").fetch : fetch;
        // patch(connect-retry): 仅 Clash 通道(代理瞬断高发)启用连接级快速重试,
        // 直连通道保持原始单次请求逻辑不动。
        let r;

        // patch(keepalive): 流式请求先发 SSE 头 + 保活帧,防止客户端超时断连
        let keepAliveTimer = null;
        if (isStreamRequest) {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
          });
          keepAliveTimer = setInterval(() => {
            try { res.write(":keepalive\n\n"); } catch (_) {}
          }, 15000);
          if (LOG) pushLog("keepalive", `started ${req.url}`);
        }

        if (clashDispatcher) {
          let lastFetchErr = null;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              r = await doFetch(UPSTREAM + req.url, {
                method: req.method,
                headers: fwd,
                body: body || undefined,
                dispatcher: clashDispatcher,
              });
              break;
            } catch (fetchErr) {
              lastFetchErr = fetchErr;
              if (LOG) pushLog("warn", `retry ${attempt}/3 ${fetchErr && fetchErr.message} ${req.url}`, { model: reqModel, detail: "upstream connection failed, retrying" });
              await new Promise((res2) => setTimeout(res2, 250 * attempt));
            }
          }
          if (!r) throw lastFetchErr;
        } else {
          r = await doFetch(UPSTREAM + req.url, {
            method: req.method,
            headers: fwd,
            body: body || undefined,
          });
        }

        // 上游返回后清除保活定时器
        if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }

        // patch(keepalive): 非200时,流式请求走 SSE error 事件关闭;非流式走原有逻辑
        if (r.status >= 400) {
          if (isStreamRequest) {
            const errPayload = JSON.stringify({ error: { message: `upstream ${r.status}`, type: "upstream_error", code: r.status } });
            res.write(`data: ${errPayload}\n\n`);
            res.write("data: [DONE]\n\n");
            res.end();
            if (LOG) pushLog("err", `upstream ${r.status} (sse-closed) ${req.url}`, { model: reqModel, detail: `upstream closed SSE stream early (HTTP ${r.status})` });
          } else {
            const out = {};
            r.headers.forEach((v, k) => {
              const lk = k.toLowerCase();
              if (["content-encoding", "transfer-encoding", "connection"].includes(lk)) return;
              out[k] = v;
            });
            res.writeHead(r.status, out);
            const reader = r.body.getReader();
            while (true) { const { done, value } = await reader.read(); if (done) break; res.write(Buffer.from(value)); }
            res.end();
            if (LOG) pushLog("err", `upstream ${r.status} ${req.url}`, { model: reqModel, detail: `upstream returned HTTP ${r.status}` });
          }
          return;
        }

        // 正常200: 流式请求已 writeHead,只需转发 headers(非流式补 writeHead)
        if (!isStreamRequest) {
          const out = {};
          r.headers.forEach((v, k) => {
            const lk = k.toLowerCase();
            if (["content-encoding", "transfer-encoding", "connection"].includes(lk)) return;
            out[k] = v;
          });
          res.writeHead(r.status, out);
        }

        const reader = r.body.getReader();
        const acc = [];
        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            acc.push(value);
            res.write(Buffer.from(value));
          }
          // patch(finish-fix): 上游流完整结束但从未发送 finish_reason 时
          // (如 muse-spark 部分后端),合成补发结算帧+[DONE],让客户端把
          // 成功生成判定为成功。中途真实错误仍走 catch,不会被伪装。
          if (sseFix) {
            let txt = "";
            try { txt = Buffer.concat(acc).toString("utf8"); } catch (_) {}
            const sawFinish = /"finish_reason"\s*:\s*"(stop|length|tool_calls|function_call|content_filter)"/.test(txt);
            if (!sawFinish) {
              res.write('data: {"id":"","object":"chat.completion.chunk","created":0,"model":"","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
              res.write("data: [DONE]\n\n");
              if (LOG) pushLog("fix", `synthesized finish_reason ${req.url}`, { model: reqModel });
            }
          }
          res.end();
          if (USAGE) recordUsage(acc, body);
        };
        pump().then(() => {
          // pump 成功:数据已完整送达客户端
          if (LOG) pushLog("res", `${r.status} ${req.url}`, { model: reqModel });
        }).catch((e) => {
          // patch(keepalive): 区分客户端主动断连 vs 其他写入错误
          const msg = e && e.message ? e.message : String(e);
          const isDisconnect = /EPIPE|ECONNRESET|ECONNABORTED|broken pipe|socket hang up|write after end/i.test(msg);
          if (isDisconnect) {
            if (LOG) pushLog("warn", `client disconnected mid-stream: ${msg} ${req.url}`, { model: reqModel, detail: `client dropped connection during streaming: ${msg}` });
          } else {
            if (LOG) pushLog("err", `stream error: ${msg} ${req.url}`, { model: reqModel, detail: `stream read error: ${msg}` });
          }
          if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
          try { res.end(); } catch (_) {}
        });
      } catch (e) {
        if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
        try {
          res.writeHead(502, { "Content-Type": "text/plain" });
          res.end("relay error: " + (e && e.message ? e.message : String(e)));
        } catch (_) {}
        if (LOG) pushLog("err", `502 ${e && e.message} ${req.url}`, { model: reqModel, detail: e && e.message });
      }
    });
    req.on("error", () => {});
  });

    // --- 统一 SPA 页面（使用统计 | 实时日志 | 配置） ---
  function serveAppPage(res) {
    const f = path.join(__dirname, "app.html");
    fs.readFile(f, "utf8", (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("app.html 不存在");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(data);
    });
  }
  // --- 实时日志 API 和页面 ---
  function serveLiveLogApi(res) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ entries: LOG_RING }));
  }


  // --- finish-fix 配置 API ---
  function serveFinishFixConfig(res) {
    const cfg = loadFinishFixConfig();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(cfg));
  }
  function handleFinishFixUpdate(req, res) {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!Array.isArray(body.enabled_models) || !body.enabled_models.every(m => typeof m === "string")) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "enabled_models must be an array of strings" }));
          return;
        }
        fs.writeFileSync(FINISH_FIX_CONFIG, JSON.stringify(body, null, 2) + "\n", "utf8");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, config: body }));
        if (LOG) pushLog("cfg", `finish-fix updated: ${body.enabled_models.length} model(s)`);
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
  }

  // Web 监控服务器(独立端口 22123)
  const webServer = http.createServer((req, res) => {
    const u = req.url || "/";
    if (u === "/api/usage" || u.startsWith("/api/usage?")) {
      serveUsage(res);
    } else if (u === "/api/health" || u.startsWith("/api/health?")) {
      serveHealth(res);
    } else if (u === "/api/finish-fix" && req.method === "GET") {
      serveFinishFixConfig(res);
    } else if (u === "/api/finish-fix" && req.method === "POST") {
      handleFinishFixUpdate(req, res);
    } else if (u === "/api/seen-models" || u.startsWith("/api/seen-models")) {
      serveSeenModels(res);
    } else if (u === "/api/live-log" || u.startsWith("/api/live-log")) {
      serveLiveLogApi(res);
    } else if (u === "/free-models" || u.startsWith("/free-models")) {
      serveFreeModels(req, res);
    } else {
      serveAppPage(res);
    }
  });

  // 带重试的 listen:--force 刚 kill 老进程,端口可能短暂 TIME_WAIT,稍等再绑
  let attempts = 0;
  const MAX_ATTEMPTS = 10;
  const tryListen = () => {
    server.listen(PORT, HOST, () => {
      console.log(
        `relay listening on http://${HOST}:${PORT} -> ${UPSTREAM} (OpenCode Zen free)` +
          (LOG ? " [log on]" : "") +
          `\n  data: ${dataDir}` +
          (values["no-web"] ? "" : `\n  web: http://${HOST}:${WEB_PORT}/`)
      );
      if (values["no-web"]) {
        console.log(`web ui skipped (--no-web)`);
      } else {
        webServer.on("error", (err) => {
          console.error(`web 界面端口 ${WEB_PORT} 不可用(${err.code || err.message}),统计界面跳过,代理不受影响`);
        });
        webServer.listen(WEB_PORT, HOST, () => {});
      }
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
