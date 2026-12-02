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

// integrations/claude-code-a2a/plugins/a2a-peer/src/hook.ts
var hook_exports = {};
__export(hook_exports, {
  HOOK_EVENTS: () => HOOK_EVENTS,
  main: () => main,
  runHook: () => runHook
});
module.exports = __toCommonJS(hook_exports);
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

// integrations/claude-code-a2a/plugins/a2a-peer/src/hook.ts
var HOOK_EVENTS = ["SessionStart", "UserPromptSubmit", "Stop", "SessionEnd"];
function readStdin(timeoutMs) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    const chunks = [];
    const t = setTimeout(() => resolve(Buffer.concat(chunks).toString("utf8")), timeoutMs);
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => {
      clearTimeout(t);
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    process.stdin.on("error", () => {
      clearTimeout(t);
      resolve("");
    });
  });
}
async function runHook(event, stdinText, env = process.env, ccPid = process.ppid) {
  try {
    if (!HOOK_EVENTS.includes(event)) return {};
    let input = {};
    try {
      input = stdinText ? JSON.parse(stdinText) : {};
    } catch {
      return {};
    }
    const dir = dataDir(env);
    const client = event === "SessionStart" ? await ensureDaemon({ dataDir: dir, daemonScript: (0, import_node_path3.join)(__dirname, "daemon.js"), env, waitMs: 3e3 }) : await connectDaemon(dir, 700);
    if (!client) return {};
    const out = await client.request("POST", `/local/hook/${event}`, { ...input, cc_pid: ccPid }, 1500);
    return out && typeof out === "object" ? out : {};
  } catch {
    return {};
  }
}
async function main() {
  const event = String(process.argv[2] ?? "");
  const stdinText = await readStdin(500);
  const out = await runHook(event, stdinText);
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
}
if (isEntry("hook")) {
  setTimeout(() => {
    process.stdout.write("{}");
    process.exit(0);
  }, 4500).unref();
  void main();
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HOOK_EVENTS,
  main,
  runHook
});
