import express from "express";
import { rateLimit } from "express-rate-limit";
import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  createHash,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { profile, specs, commerce } from "./commerce.js";
import { chat } from "./genie.js";
const db = new DatabaseSync(process.env.DB_PATH || "twiggy.sqlite");
db.exec(
  "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,password TEXT,state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER, expires INTEGER)",
);
const app = express(),
  port = Number(process.env.PORT || 4317);
app.use(express.json({ limit: "16kb" }), express.static("public"));
app.disable("x-powered-by");
app.use(
  ["/api/signup", "/api/login", "/api/eval/token"],
  rateLimit({
    windowMs: 60000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Please retry in a minute." },
  }),
);
const hash = (v) => createHash("sha256").update(v).digest("hex");
function issue(uid) {
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
    hash(token),
    uid,
    Date.now() + 86400000,
  );
  return { token };
}
const credentials = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(8).max(128),
});
app.post(["/api/eval/token", "/api/signup"], (req, res) => {
  const p = profile.parse(req.body);
  let email = null,
    password = null;
  if (req.path.endsWith("signup")) {
    const c = credentials.parse(req.body);
    email = c.email;
    const salt = randomBytes(16).toString("hex");
    password = salt + "." + scryptSync(c.password, salt, 64).toString("hex");
  }
  const u = db
    .prepare("INSERT INTO users(email,password,state) VALUES(?,?,?)")
    .run(
      email,
      password,
      JSON.stringify({ profile: p, cart: {}, orders: [], memory: {} }),
    );
  res.json(issue(Number(u.lastInsertRowid)));
});
app.post("/api/login", (req, res) => {
  const c = credentials.parse(req.body),
    u = db.prepare("SELECT * FROM users WHERE email=?").get(c.email);
  if (
    !u ||
    !timingSafeEqual(
      scryptSync(c.password, u.password.split(".")[0], 64),
      Buffer.from(u.password.split(".")[1], "hex"),
    )
  )
    return res.status(401).json({ error: "Invalid login" });
  res.json(issue(u.id));
});
app.use((req, res, next) => {
  req.token = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  req.uid =
    req.token &&
    db
      .prepare("SELECT uid FROM sessions WHERE hash=? AND expires>?")
      .get(hash(req.token), Date.now())?.uid;
  if (!req.uid) return res.status(401).json({ error: "Bearer token required" });
  next();
});
function transaction(uid, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const s = JSON.parse(
        db.prepare("SELECT state FROM users WHERE id=?").get(uid).state,
      ),
      result = fn(s);
    db.prepare("UPDATE users SET state=? WHERE id=?").run(
      JSON.stringify(s),
      uid,
    );
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
const invoke = (uid, n, a) => transaction(uid, (s) => commerce(s, n, a));
app.get("/api/profile", (req, res) =>
  res.json(transaction(req.uid, (s) => s.profile)),
);
app.put("/api/profile", (req, res) =>
  res.json(
    transaction(req.uid, (s) => {
      s.profile = profile.parse(req.body);
      s.cart = {};
      s.memory = {};
      s.preview = null;
      return s.profile;
    }),
  ),
);
for (const n of Object.keys(specs))
  app.post("/api/" + n, (req, res) =>
    res.json(invoke(req.uid, n, req.body ?? {})),
  );
app.post("/mcp", async (req, res) => {
  const server = new McpServer({ name: "twiggy", version: "1.0.0" });
  for (const [n, [inputSchema, outputSchema, description]] of Object.entries(
    specs,
  ))
    server.registerTool(
      n,
      { description, inputSchema, outputSchema },
      async (args) => {
        const result = z.object(outputSchema).parse(invoke(req.uid, n, args));
        return {
          structuredContent: result,
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      },
    );
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (_, res) => res.sendStatus(405));
app.get("/api/orders/:id/events", (req, res) => {
  const read = () =>
    invoke(req.uid, "track_order", { order_id: req.params.id }).status;
  let status = read();
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    "X-Accel-Buffering": "no",
  });
  const send = () => res.write("data: " + JSON.stringify({ status }) + "\n\n");
  const terminal = () => ["DELIVERED", "CANCELLED"].includes(status);
  send();
  if (terminal()) return res.end();
  const timer = setInterval(() => {
    const next = read();
    if (next !== status) {
      status = next;
      send();
    }
    if (terminal()) res.end();
  }, 1000);
  res.on("close", () => clearInterval(timer));
});
const active = new Set();
app.post("/api/chat", async (req, res) => {
  const t = z.string().min(1).max(2000).parse(req.body.text);
  if (active.has(req.uid))
    return res.status(409).json({ error: "Finish current turn first" });
  active.add(req.uid);
  res.type("application/x-ndjson");
  const emit = (e) => res.write(JSON.stringify(e) + "\n");
  try {
    const memory = transaction(req.uid, (s) => ({
      ...s.memory,
      budget: s.profile.budget,
    }));
    const reply = await chat(
      "http://127.0.0.1:" + port + "/mcp",
      req.token,
      t,
      memory,
      emit,
    );
    transaction(req.uid, (s) => {
      s.memory = memory;
    });
    emit({
      reply,
      ...(reply.startsWith("Order placed") ? { order_id: memory.order } : {}),
    });
  } catch (e) {
    transaction(req.uid, (s) => {
      s.memory.id = null;
    });
    emit({ error: e.message });
  } finally {
    active.delete(req.uid);
    res.end();
  }
});
app.use((err, req, res, next) =>
  res.status(400).json({
    error:
      err instanceof z.ZodError
        ? "Invalid input: " + err.issues.map((i) => i.path.join(".")).join(", ")
        : err.message.includes("UNIQUE")
          ? "Account unavailable"
          : err.message,
  }),
);
app
  .listen(port)
  .on("listening", () => console.log("Twiggy listening on " + port))
  .on("error", (e) => {
    throw e;
  });
