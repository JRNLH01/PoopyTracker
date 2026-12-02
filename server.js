require("dotenv").config();
const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const path = require("path");

const app = express();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes("localhost")
    ? { rejectUnauthorized: false } : false
});
const production = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET;
if (production && (!sessionSecret || sessionSecret.length < 32)) {
  throw new Error("Set SESSION_SECRET to a random value of at least 32 characters.");
}
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: {
  directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"],
    imgSrc: ["'self'", "data:"], connectSrc: ["'self'"], fontSrc: ["'self'"],
    objectSrc: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: production ? [] : null
  }
}}));
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false, limit: "20kb" }));
app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  secret: sessionSecret || "local-development-secret-change-this",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, secure: production, sameSite: "strict", maxAge: 7 * 24 * 60 * 60 * 1000 }
}));
app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: "draft-7", legacyHeaders: false }));
app.use("/api", rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false }));

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      username VARCHAR(20) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS poop_logs (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      difficulty SMALLINT CHECK (difficulty BETWEEN 1 AND 10),
      duration VARCHAR(10) CHECK (duration IN ('1-3m','3-5m','5-10m','10-15m','15m+')),
      consistency VARCHAR(12) CHECK (consistency IN ('watery','soft','formed','hard')),
      notes VARCHAR(300),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS poop_logs_user_time_idx ON poop_logs(user_id, logged_at DESC);
    CREATE INDEX IF NOT EXISTS poop_logs_time_idx ON poop_logs(logged_at DESC);
  `);
}
function csrf(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const token = req.get("x-csrf-token");
  if (!req.session.csrfToken || !token || token.length !== req.session.csrfToken.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrfToken))) {
    return res.status(403).json({ error: "Your session expired. Refresh and try again." });
  }
  next();
}
function auth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "Please sign in first." });
  next();
}
app.get("/api/session", (req, res) => {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  res.json({ user: req.session.username ? { username: req.session.username } : null, csrfToken: req.session.csrfToken });
});
app.post("/api/auth/register", csrf, async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: "Username must be 3–20 characters using letters, numbers or underscores." });
  if (password.length < 10 || password.length > 72) return res.status(400).json({ error: "Password must be 10–72 characters." });
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query("INSERT INTO users(username,password_hash) VALUES($1,$2) RETURNING id,username", [username, hash]);
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: "Could not create session." });
      req.session.userId = result.rows[0].id;
      req.session.username = result.rows[0].username;
      req.session.csrfToken = crypto.randomBytes(32).toString("hex");
      req.session.save(() => res.status(201).json({ user: { username }, csrfToken: req.session.csrfToken }));
    });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "That username is already taken." });
    console.error(e); res.status(500).json({ error: "Registration failed." });
  }
});
app.post("/api/auth/login", csrf, async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  const result = await pool.query("SELECT id,username,password_hash FROM users WHERE LOWER(username)=LOWER($1)", [username]);
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: "Incorrect username or password." });
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Could not create session." });
    req.session.userId = user.id; req.session.username = user.username;
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    req.session.save(() => res.json({ user: { username: user.username }, csrfToken: req.session.csrfToken }));
  });
});
app.post("/api/auth/logout", auth, csrf, (req, res) => req.session.destroy(() => res.clearCookie("connect.sid").json({ ok: true })));

app.use("/api", csrf);
app.post("/api/logs", auth, async (req, res) => {
  const { loggedAt, difficulty, duration, consistency, notes } = req.body;
  const date = loggedAt ? new Date(loggedAt) : new Date();
  if (Number.isNaN(date.getTime()) || date > new Date(Date.now() + 60000) || date < new Date("2000-01-01")) return res.status(400).json({ error: "Choose a valid date and time." });
  const d = difficulty === "" || difficulty == null ? null : Number(difficulty);
  if (d !== null && (!Number.isInteger(d) || d < 1 || d > 10)) return res.status(400).json({ error: "Difficulty must be between 1 and 10." });
  const allowedDuration = ["1-3m","3-5m","5-10m","10-15m","15m+"];
  const allowedConsistency = ["watery","soft","formed","hard"];
  if (duration && !allowedDuration.includes(duration)) return res.status(400).json({ error: "Invalid duration." });
  if (consistency && !allowedConsistency.includes(consistency)) return res.status(400).json({ error: "Invalid consistency." });
  const result = await pool.query(
    `INSERT INTO poop_logs(user_id,logged_at,difficulty,duration,consistency,notes)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.session.userId, date, d, duration || null, consistency || null, String(notes || "").trim().slice(0,300) || null]
  );
  res.status(201).json({ log: result.rows[0] });
});
app.get("/api/logs", auth, async (req, res) => {
  const from = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 30 * 86400000);
  const to = req.query.to ? new Date(req.query.to) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return res.status(400).json({ error: "Invalid date range." });
  const result = await pool.query(
    "SELECT id,logged_at,difficulty,duration,consistency,notes FROM poop_logs WHERE user_id=$1 AND logged_at >= $2 AND logged_at <= $3 ORDER BY logged_at DESC",
    [req.session.userId, from, to]
  );
  res.json({ logs: result.rows });
});
app.patch("/api/logs/:id", auth, async (req, res) => {
  const { difficulty, duration, consistency, notes, loggedAt } = req.body;
  const d = difficulty === "" || difficulty == null ? null : Number(difficulty);
  const date = new Date(loggedAt);
  if (Number.isNaN(date.getTime()) || date > new Date(Date.now() + 60000) || date < new Date("2000-01-01")) return res.status(400).json({ error: "Choose a valid date and time." });
  if (d !== null && (!Number.isInteger(d) || d < 1 || d > 10)) return res.status(400).json({ error: "Difficulty must be between 1 and 10." });
  if (duration && !["1-3m","3-5m","5-10m","10-15m","15m+"].includes(duration)) return res.status(400).json({ error: "Invalid duration." });
  if (consistency && !["watery","soft","formed","hard"].includes(consistency)) return res.status(400).json({ error: "Invalid consistency." });
  const result = await pool.query(
    `UPDATE poop_logs SET logged_at=$1,difficulty=$2,duration=$3,consistency=$4,notes=$5
     WHERE id=$6 AND user_id=$7 RETURNING *`,
    [date,d,duration || null,consistency || null,String(notes || "").trim().slice(0,300) || null,req.params.id,req.session.userId]
  );
  if (!result.rowCount) return res.status(404).json({ error: "Log not found." });
  res.json({ log: result.rows[0] });
});
app.delete("/api/logs/:id", auth, async (req, res) => {
  const result = await pool.query("DELETE FROM poop_logs WHERE id=$1 AND user_id=$2", [req.params.id, req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ error: "Log not found." });
  res.json({ ok: true });
});
app.get("/api/stats", auth, async (req, res) => {
  const from = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 7 * 86400000);
  const to = req.query.to ? new Date(req.query.to) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return res.status(400).json({ error: "Invalid date range." });
  const result = await pool.query(`
    SELECT COUNT(*)::int AS total, ROUND(AVG(difficulty)::numeric,1) AS avg_difficulty,
      COUNT(*) FILTER (WHERE consistency='watery')::int AS watery,
      COUNT(*) FILTER (WHERE consistency='formed')::int AS formed,
      COUNT(*) FILTER (WHERE consistency='soft')::int AS soft,
      COUNT(*) FILTER (WHERE consistency='hard')::int AS hard,
      COUNT(*) FILTER (WHERE duration IS NOT NULL)::int AS duration_answered
    FROM poop_logs WHERE user_id=$1 AND logged_at >= $2 AND logged_at <= $3`,
    [req.session.userId, from, to]
  );
  res.json({ stats: result.rows[0] });
});
app.get("/api/leaderboard", auth, async (req, res) => {
  const period = ["week","month","year"].includes(req.query.period) ? req.query.period : "week";
  const interval = period === "week" ? "7 days" : period === "month" ? "1 month" : "1 year";
  const result = await pool.query(`
    SELECT u.username, COUNT(l.id)::int AS total
    FROM users u JOIN poop_logs l ON l.user_id=u.id
    WHERE l.logged_at >= NOW() - $1::interval
    GROUP BY u.id,u.username ORDER BY total DESC,u.username ASC LIMIT 20`, [interval]);
  res.json({ period, entries: result.rows });
});
app.use(express.static(path.join(__dirname, "public"), { maxAge: production ? "1h" : 0 }));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
initDb().then(() => {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Poopy listening on ${port}`));
}).catch(err => { console.error("Database initialization failed", err); process.exit(1); });
