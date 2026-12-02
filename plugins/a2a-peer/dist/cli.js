"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// integrations/claude-code-a2a/plugins/a2a-peer/src/cli.ts
var cli_exports = {};
__export(cli_exports, {
  main: () => main
});
module.exports = __toCommonJS(cli_exports);
var import_node_path3 = require("node:path");

// integrations/claude-code-a2a/plugins/a2a-peer/src/shared/local.ts
var http = __toESM(require("node:http"));
var import_node_child_process = require("node:child_process");
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");
var DAEMON_JSON = "daemon.json";
function readDaemonInfo(dataDir2) {
  try {
    const p = (0, import_node_path.join)(dataDir2, DAEMON_JSON);
    if (!(0, import_node_fs.existsSync)(p)) return null;
    const j = JSON.parse((0, import_node_fs.readFileSync)(p, "utf8"));
    return j && typeof j.port === "number" && typeof j.token === "string" ? j : null;
  } catch {
    return null;
  }
}
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
var LocalClient = class {
  constructor(info) {
    this.info = info;
  }
  request(method, path, body, timeoutMs = 2e3) {
    return new Promise((resolve, reject) => {
      const data = body === void 0 ? void 0 : Buffer.from(JSON.stringify(body), "utf8");
      const req = http.request(
        {
          host: "127.0.0.1",
          port: this.info.port,
          method,
          path,
          headers: {
            authorization: `Bearer ${this.info.token}`,
            ...data ? { "content-type": "application/json", "content-length": String(data.length) } : {}
          }
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            clearTimeout(timer);
            const text = Buffer.concat(chunks).toString("utf8");
            let parsed = null;
            try {
              parsed = text ? JSON.parse(text) : null;
            } catch {
              parsed = text;
            }
            if ((res.statusCode ?? 500) >= 400) {
              const msg = parsed && typeof parsed === "object" && "error" in parsed ? String(parsed.error) : `HTTP ${res.statusCode}`;
              reject(new Error(msg));
            } else resolve(parsed);
          });
        }
      );
      const timer = setTimeout(() => req.destroy(new Error(`local API timed out after ${timeoutMs}ms`)), timeoutMs);
      req.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      if (data) req.write(data);
      req.end();
    });
  }
  async health(timeoutMs = 1e3) {
    try {
      const r = await this.request("GET", "/local/health", void 0, timeoutMs);
      return !!r?.ok;
    } catch {
      return false;
    }
  }
  /**
   * Subscribe to the server-sent events for one MCP connection. `onEvent` gets
   * each event's name and parsed data. Returns a closer; `onClose` fires when
   * the stream ends for any reason (the caller reconnects).
   */
  events(conn, onEvent, onClose) {
    let closed = false;
    const req = http.request({
      host: "127.0.0.1",
      port: this.info.port,
      method: "GET",
      path: `/local/events?conn=${encodeURIComponent(conn)}`,
      headers: { authorization: `Bearer ${this.info.token}`, accept: "text/event-stream" }
    });
    const finish = () => {
      if (closed) return;
      closed = true;
      onClose();
    };
    req.on("response", (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        finish();
        return;
      }
      res.setEncoding("utf8");
      let buf = "";
      res.on("data", (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          let name = "message";
          const data = [];
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) name = line.slice(6).trim();
            else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
          }
          if (!data.length) continue;
          try {
            onEvent(name, JSON.parse(data.join("\n")));
          } catch {
          }
        }
      });
      res.on("end", finish);
      res.on("close", finish);
      res.on("error", finish);
    });
    req.on("error", finish);
    req.end();
    return () => {
      closed = true;
      req.destroy();
    };
  }
};
async function connectDaemon(dataDir2, timeoutMs = 1e3) {
  const info = readDaemonInfo(dataDir2);
  if (!info || !pidAlive(info.pid)) return null;
  const c = new LocalClient(info);
  return await c.health(timeoutMs) ? c : null;
}
async function ensureDaemon(opts) {
  const up = await connectDaemon(opts.dataDir);
  if (up) return up;
  if (!(0, import_node_fs.existsSync)(opts.daemonScript)) return null;
  try {
    const child = (0, import_node_child_process.spawn)(process.execPath, [opts.daemonScript], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...opts.env ?? process.env, CLAUDE_PLUGIN_DATA: opts.dataDir }
    });
    child.unref();
  } catch {
    return null;
  }
  const deadline = Date.now() + (opts.waitMs ?? 3e3);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    const c = await connectDaemon(opts.dataDir, 500);
    if (c) return c;
  }
  return null;
}

// integrations/claude-code-a2a/plugins/a2a-peer/src/shared/paths.ts
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
var MARKETPLACE_NAME = "a2a-peer-plugin";
function dataDir(env = process.env) {
  const d = env.CLAUDE_PLUGIN_DATA || (0, import_node_path2.join)(env.HOME || env.USERPROFILE || ".", ".claude", "plugins", "data", `a2a-peer-${MARKETPLACE_NAME}`);
  (0, import_node_fs2.mkdirSync)(d, { recursive: true });
  return d;
}

// integrations/claude-code-a2a/plugins/a2a-peer/src/shared/entry.ts
function isEntry(name) {
  const script = String(process.argv[1] ?? "");
  const last = script.split(/[\\/]/).pop() ?? "";
  return last === `${name}.js` || last === `${name}.cjs`;
}

// integrations/claude-code-a2a/plugins/a2a-peer/src/cli.ts
var USAGE = `usage: cli.js <command> [args]
  peers                         list paired peers
  inbox                         unread A2A items for this session
  tasks [in|out] [open]         A2A tasks
  pair [code]                   no code: print MY pairing code; with a code: pair with them
  unpair <peer>                 unpair and forget a peer
  trust <peer> <blocked|inform|collaborate|full> [for <duration>]
  label <text>                  name this session for peers (to_session)
  log [n]                       last n audit entries
  status                        daemon, endpoint, delivery mode`;
async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "--help") {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  const dir = dataDir();
  const client = await ensureDaemon({ dataDir: dir, daemonScript: (0, import_node_path3.join)(__dirname, "daemon.js"), waitMs: 4e3 });
  if (!client) {
    process.stdout.write("The a2a-peer daemon is not running and could not be started. Check that node >= 20 is on PATH.\n");
    return 1;
  }
  const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const session = await client.request("POST", "/local/register", { cwd, cc_pid: process.ppid, probe: true }).catch(() => ({ conn: "", session_id: null }));
  const base = { session_id: session.session_id, cwd };
  const tool = (name, args) => client.request("POST", `/local/tool/${name}`, { args, ...base }, 15e3);
  let r;
  switch (cmd) {
    case "peers":
      r = await tool("a2a_peers", {});
      break;
    case "inbox":
      r = await tool("a2a_inbox", {});
      break;
    case "tasks":
      r = await tool("a2a_tasks", { direction: rest.find((x) => x === "in" || x === "out"), open: rest.includes("open") });
      break;
    case "pair":
      r = await client.request("POST", "/local/pair", { code: rest.join(" ").trim(), ...base }, 15e3);
      break;
    case "unpair":
      r = await client.request("POST", "/local/pair", { action: "revoke", peer: rest[0], ...base }, 1e4);
      break;
    case "trust": {
      const [peer, level, maybeFor, dur] = rest;
      const expires_in = maybeFor === "for" ? dur : maybeFor;
      r = await client.request("POST", "/local/trust", { peer, level, ...expires_in ? { expires_in } : {}, ...base });
      break;
    }
    case "label":
      r = await client.request("POST", "/local/label", { label: rest.join(" "), ...base });
      break;
    case "log":
      r = await client.request("POST", "/local/log", { n: Number(rest[0]) || 30, ...base });
      break;
    case "status":
      r = await client.request("POST", "/local/status", base);
      break;
    default:
      process.stdout.write(USAGE + "\n");
      return 2;
  }
  process.stdout.write(String(r?.text ?? "") + "\n");
  return String(r?.text ?? "").startsWith("error:") ? 1 : 0;
}
if (isEntry("cli")) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      process.stdout.write(`error: ${e.message}
`);
      process.exit(1);
    }
  );
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  main
});
