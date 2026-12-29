#!/usr/bin/env node
// Cross-platform port of tools/cdp-capture.py (real Chrome oracle over raw CDP).
//
// Usage: node tools/cdp-capture.mjs <url> <outdir> [click_delay_seconds]
//
// Writes into <outdir>: zc.json, fo-N-req.bin, fo-N-resp.bin, fo-N-headers.json, ray.txt, result.json.
// Needs Node 22+ (global WebSocket) and Chrome (CHROME_PATH or the default install path).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TARGET_URL = process.argv[2] ?? "https://dashboard.nonecap.com/signup";
const OUT = process.argv[3] ?? "/tmp/chrome-capture";
const CLICK_DELAY = Number(process.argv[4] ?? 7.0);
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function chromePath() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = process.platform === "win32"
    ? [
        join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
        join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
        join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
        join(process.env.PROGRAMFILES ?? "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
      ]
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
      : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const path of candidates) if (existsSync(path)) return path;
  throw new Error("Chrome not found; set CHROME_PATH");
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.handlers = [];
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result ?? {});
        return;
      }
      for (const handler of this.handlers) {
        if (handler.method !== message.method) continue;
        if (handler.session !== undefined && handler.session !== message.sessionId) continue;
        try {
          handler.fn(message.params ?? {}, message.sessionId);
        } catch (error) {
          console.error("handler error", error);
        }
      }
    });
  }
  send(method, params = {}, session) {
    const id = this.next++;
    const payload = { id, method, params };
    if (session) payload.sessionId = session;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(method, fn, session) {
    this.handlers.push({ method, fn, session });
  }
}

async function main() {
  const port = 9333 + Math.floor(Math.random() * 500);
  const headless = process.env.HEADED !== "1";
  const chrome = spawn(chromePath(), [
    ...(headless ? ["--headless=new"] : []),
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(tmpdir(), `cdp-capture-${Date.now()}`)}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-blink-features=AutomationControlled",
    "--window-size=1331,939",
    "--lang=en-US",
    "about:blank",
  ], { stdio: "ignore" });
  const cleanup = () => {
    try { chrome.kill("SIGKILL"); } catch {}
  };
  process.on("exit", cleanup);

  let wsUrl = null;
  for (let attempt = 0; attempt < 80 && !wsUrl; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      const info = await response.json();
      wsUrl = info.webSocketDebuggerUrl ?? null;
    } catch {}
    if (!wsUrl) await sleep(250);
  }
  if (!wsUrl) throw new Error("Chrome DevTools endpoint did not come up");

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const cdp = new CDP(ws);
  const evaluate = async (expression, session) => {
    const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, session);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result?.value;
  };

  const targets = await cdp.send("Target.getTargets");
  const pageInfo = targets.targetInfos.find((target) => target.type === "page");
  if (!pageInfo) throw new Error("no page target");
  const { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId: pageInfo.targetId, flatten: true });
  await cdp.send("Page.enable", {}, sid);
  await cdp.send("Runtime.enable", {}, sid);
  await cdp.send("Network.enable", {}, sid);
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sid);

  let foCount = 0;
  const foReqs = new Map();
  const armed = new Set();
  let phase = 0;
  let rayId = null;

  const findArray = async (child, frames) => {
    for (const frame of frames) {
      for (const scope of frame.scopeChain ?? []) {
        const objectId = scope.object?.objectId;
        if (!objectId) continue;
        let properties;
        try {
          properties = await cdp.send("Runtime.getProperties", { objectId, ownProperties: true }, child);
        } catch {
          continue;
        }
        for (const property of properties.result ?? []) {
          const value = property.value ?? {};
          const description = value.description ?? "";
          if (value.className === "Uint8Array" && description.includes("128")) return value.objectId;
        }
      }
    }
    return null;
  };

  const readArray = async (child, objectId) => {
    const properties = await cdp.send("Runtime.getProperties", { objectId, ownProperties: true }, child);
    const values = {};
    for (const property of properties.result ?? []) {
      const name = property.name ?? "";
      if (/^\d+$/.test(name)) values[Number(name)] = property.value?.value;
    }
    if (Object.keys(values).length !== 128) return null;
    return Array.from({ length: 128 }, (_, index) => values[index]);
  };

  const onPaused = async (child, params) => {
    try {
      const frames = params.callFrames ?? [];
      if (phase === 0) {
        const found = await findArray(child, frames);
        if (found) {
          phase = 1;
          await cdp.send("Debugger.stepOut", {}, child);
          return;
        }
        await cdp.send("Debugger.resume", {}, child);
        return;
      }
      if (phase === 1) {
        const found = await findArray(child, frames);
        if (found) {
          const array = await readArray(child, found);
          if (array) {
            console.log("captured 128-byte session key");
            writeFileSync(join(OUT, "zc.json"), JSON.stringify(array));
            phase = 2;
          }
        }
        await cdp.send("Debugger.resume", {}, child);
        return;
      }
      await cdp.send("Debugger.resume", {}, child);
    } catch (error) {
      console.error("paused error", error.message);
      try { await cdp.send("Debugger.resume", {}, child); } catch {}
    }
  };

  const onScript = async (child, params) => {
    const url = params.url ?? "";
    if (!url.includes("/turnstile/f/av0/rch/") || armed.has(child)) return;
    armed.add(child);
    console.log("challenge script", child.slice(0, 6), params.scriptId);
    try {
      const result = await cdp.send("Runtime.evaluate", { expression: "crypto.getRandomValues", objectGroup: "zc" }, child);
      const objectId = result.result?.objectId;
      if (objectId) {
        const breakpoint = await cdp.send("Debugger.setBreakpointOnFunctionCall", { objectId }, child);
        console.log("armed breakpoint", JSON.stringify(breakpoint));
      }
    } catch (error) {
      console.error("arm error", error.message);
    }
  };

  const onRequest = async (child, params) => {
    const request = params.request ?? {};
    const url = request.url ?? "";
    if (!url.includes("/fo/")) return;
    foCount += 1;
    const entries = request.postDataEntries ?? [];
    const raw = entries.length && entries[0].bytes ? Buffer.from(entries[0].bytes, "base64") : Buffer.from(request.postData ?? "", "latin1");
    writeFileSync(join(OUT, `fo-${foCount}-req.bin`), raw);
    writeFileSync(join(OUT, `fo-${foCount}-headers.json`), JSON.stringify(request.headers ?? {}, null, 1));
    foReqs.set(`${child}:${params.requestId}`, foCount);
    const parts = url.split("/fo/")[1].split("/");
    if (parts.length >= 2 && !rayId) {
      rayId = parts[1];
      writeFileSync(join(OUT, "ray.txt"), rayId);
    }
    console.log(`[fo ${foCount}] req ${raw.length} bytes ray=${parts[1] ?? "?"}`);
  };

  const onFinished = async (child, params) => {
    const key = `${child}:${params.requestId}`;
    if (!foReqs.has(key)) return;
    try {
      const result = await cdp.send("Network.getResponseBody", { requestId: params.requestId }, child);
      const raw = result.base64Encoded ? Buffer.from(result.body, "base64") : Buffer.from(result.body, "latin1");
      writeFileSync(join(OUT, `fo-${foReqs.get(key)}-resp.bin`), raw);
      console.log(`[fo ${foReqs.get(key)}] resp ${raw.length} bytes`);
    } catch (error) {
      console.error("resp error", error.message);
    }
  };

  cdp.on("Target.attachedToTarget", (params) => {
    const child = params.sessionId;
    const info = params.targetInfo ?? {};
    if (info.type === "iframe") {
      console.log("attached iframe", (info.url ?? "").slice(0, 80));
      cdp.on("Debugger.scriptParsed", (event) => { onScript(child, event); }, child);
      cdp.on("Debugger.paused", (event) => { onPaused(child, event); }, child);
      cdp.on("Network.requestWillBeSent", (event) => { onRequest(child, event); }, child);
      cdp.on("Network.loadingFinished", (event) => { onFinished(child, event); }, child);
      (async () => {
        try {
          await cdp.send("Debugger.enable", {}, child);
          await cdp.send("Runtime.enable", {}, child);
          await cdp.send("Network.enable", { maxPostDataSize: 10_000_000, maxResourceBufferSize: 50_000_000, maxTotalBufferSize: 200_000_000 }, child);
        } catch (error) {
          console.error("setup error", error.message);
        }
        if (params.waitingForDebugger) {
          try { await cdp.send("Runtime.runIfWaitingForDebugger", {}, child); } catch {}
        }
      })();
      return;
    }
    if (params.waitingForDebugger) {
      cdp.send("Runtime.runIfWaitingForDebugger", {}, child).catch(() => {});
    }
  }, sid);

  await cdp.send("Page.navigate", { url: TARGET_URL }, sid);
  await sleep(1000);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const banner = await evaluate(`(() => {
      const b = document.querySelector('[class*="banner"]');
      if (!b) return 'none';
      const btn = [...b.querySelectorAll('button')].find(x => /accept/i.test(x.innerText));
      if (btn) { btn.click(); return 'clicked'; }
      return 'nobtn';
    })()`, sid);
    if (banner === "clicked") {
      console.log("banner accepted");
      break;
    }
    await sleep(300);
  }

  let token = null;
  let clicked = false;
  let lastClick = 0;
  const started = Date.now();
  while (Date.now() - started < 40000) {
    await sleep(400);
    let info;
    try {
      info = JSON.parse(await evaluate(`(() => {
        const d = document.querySelector('.cf-turnstile');
        const inp = document.querySelector('input[name="cf-turnstile-response"]');
        if (!d) return JSON.stringify({d: null});
        const r = d.getBoundingClientRect();
        return JSON.stringify({d: [r.left, r.top, r.width, r.height], token: inp ? inp.value : null});
      })()`, sid));
    } catch {
      continue;
    }
    if (info.token) {
      token = info.token;
      break;
    }
    const elapsed = (Date.now() - started) / 1000;
    if (info.d && info.d[2] > 0 && (!clicked || Date.now() - lastClick > 1600) && elapsed > CLICK_DELAY) {
      const [left, top] = info.d;
      const x = left + 93;
      const y = top + 32.5;
      console.log(`clicking at ${x.toFixed(1)},${y.toFixed(1)} at ${elapsed.toFixed(1)}s`);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sid);
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sid);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sid);
      clicked = true;
      lastClick = Date.now();
    }
  }
  console.log("token:", (token ?? "").slice(0, 40), (token ?? "").length);
  writeFileSync(join(OUT, "result.json"), JSON.stringify({ token }));
  await sleep(300);
  try { ws.close(); } catch {}
  cleanup();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
