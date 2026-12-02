require("dotenv").config();
const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const ExcelJS = require("exceljs");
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
    CREATE TABLE IF NOT EXISTS friendships (
      id BIGSERIAL PRIMARY KEY,
      user_low BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_high BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requested_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (user_low < user_high),
      UNIQUE(user_low,user_high)
    );
    CREATE INDEX IF NOT EXISTS friendships_low_idx ON friendships(user_low,status);
    CREATE INDEX IF NOT EXISTS friendships_high_idx ON friendships(user_high,status);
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
  const confirmPassword = String(req.body.confirmPassword || "");
  if (password !== confirmPassword) return res.status(400).json({ error: "Passwords do not match." });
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

// Friend requests require explicit acceptance before any tracker data is shared.
app.get("/api/friends", auth, async (req, res) => {
  const uid = req.session.userId;
  const result = await pool.query(`
    SELECT f.id, f.status, f.requested_by,
      CASE WHEN f.user_low=$1 THEN f.user_high ELSE f.user_low END AS other_id,
      u.username
    FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.user_low=$1 THEN f.user_high ELSE f.user_low END
    WHERE (f.user_low=$1 OR f.user_high=$1) AND f.status IN ('pending','accepted')
    ORDER BY f.updated_at DESC`, [uid]);
  res.json({
    friends: result.rows.filter(r => r.status === 'accepted'),
    incoming: result.rows.filter(r => r.status === 'pending' && String(r.requested_by) !== String(uid)),
    outgoing: result.rows.filter(r => r.status === 'pending' && String(r.requested_by) === String(uid))
  });
});
app.post("/api/friends/requests", auth, async (req, res) => {
  const username = String(req.body.username || '').trim();
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: "Enter a valid username." });
  const found = await pool.query("SELECT id,username FROM users WHERE LOWER(username)=LOWER($1)", [username]);
  if (!found.rowCount) return res.status(404).json({ error: "That user could not be found." });
  const other = found.rows[0]; const uid = Number(req.session.userId); const oid = Number(other.id);
  if (uid === oid) return res.status(400).json({ error: "You cannot add yourself." });
  const low = Math.min(uid, oid), high = Math.max(uid, oid);
  const existing = await pool.query("SELECT * FROM friendships WHERE user_low=$1 AND user_high=$2", [low, high]);
  if (existing.rowCount && existing.rows[0].status === 'accepted') return res.status(409).json({ error: "You are already friends." });
  if (existing.rowCount && existing.rows[0].status === 'pending') return res.status(409).json({ error: "A friend request is already pending." });
  await pool.query(`INSERT INTO friendships(user_low,user_high,requested_by,status)
    VALUES($1,$2,$3,'pending') ON CONFLICT(user_low,user_high)
    DO UPDATE SET requested_by=EXCLUDED.requested_by,status='pending',updated_at=NOW()`, [low,high,uid]);
  res.status(201).json({ ok: true, message: `Friend request sent to ${other.username}.` });
});
app.patch("/api/friends/requests/:id", auth, async (req, res) => {
  const action = req.body.action;
  if (!['accept','reject'].includes(action)) return res.status(400).json({ error: "Choose accept or reject." });
  const status = action === 'accept' ? 'accepted' : 'rejected';
  const result = await pool.query(`UPDATE friendships SET status=$1,updated_at=NOW()
    WHERE id=$2 AND status='pending' AND requested_by<>$3
    AND (user_low=$3 OR user_high=$3) RETURNING id`, [status,req.params.id,req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ error: "Incoming request not found." });
  res.json({ ok: true });
});
app.delete("/api/friends/:id", auth, async (req, res) => {
  const result = await pool.query("DELETE FROM friendships WHERE id=$1 AND status='accepted' AND (user_low=$2 OR user_high=$2)", [req.params.id,req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ error: "Friend not found." });
  res.json({ ok: true });
});
app.get("/api/friends/:id/logs", auth, async (req, res) => {
  const relation = await pool.query(`SELECT 1 FROM friendships WHERE id=$1 AND status='accepted' AND (user_low=$2 OR user_high=$2)`, [req.params.id,req.session.userId]);
  if (!relation.rowCount) return res.status(403).json({ error: "You need an accepted friendship to view this tracker." });
  const friend = await pool.query(`SELECT CASE WHEN user_low=$1 THEN user_high ELSE user_low END AS friend_id FROM friendships WHERE id=$2`, [req.session.userId,req.params.id]);
  const logs = await pool.query(`SELECT id,logged_at,difficulty,duration,consistency,notes FROM poop_logs WHERE user_id=$1 ORDER BY logged_at DESC LIMIT 200`, [friend.rows[0].friend_id]);
  res.json({ logs: logs.rows });
});
function exportQueryDates(req) {
  const from = req.query.from ? new Date(req.query.from) : new Date('2000-01-01T00:00:00Z');
  const to = req.query.to ? new Date(req.query.to) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new Error('Invalid date range.');
  return [from,to];
}
async function fetchExportData(userId, dates) {
  const result = await pool.query(
    `SELECT logged_at,difficulty,duration,consistency,notes
     FROM poop_logs WHERE user_id=$1 AND logged_at BETWEEN $2 AND $3
     ORDER BY logged_at`, [userId, ...dates]
  );
  const counts = new Map();
  for (const row of result.rows) {
    const d = new Date(row.logged_at);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const months = [];
  const cursor = new Date(Date.UTC(dates[0].getUTCFullYear(), dates[0].getUTCMonth(), 1));
  const last = new Date(Date.UTC(dates[1].getUTCFullYear(), dates[1].getUTCMonth(), 1));
  while (cursor <= last) {
    const year = cursor.getUTCFullYear(), month = cursor.getUTCMonth();
    const key = `${year}-${String(month+1).padStart(2,'0')}`;
    months.push({ year, monthName: cursor.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }), total: counts.get(key) || 0 });
    cursor.setUTCMonth(cursor.getUTCMonth()+1);
  }
  return { logs: result.rows, months };
}
app.get('/api/export.txt', auth, async (req,res) => {
  let dates; try { dates=exportQueryDates(req); } catch(e) { return res.status(400).json({error:e.message}); }
  const { logs, months } = await fetchExportData(req.session.userId, dates);
  const grouped = new Map();
  for (const m of months) { if (!grouped.has(m.year)) grouped.set(m.year, []); grouped.get(m.year).push(`${m.monthName}: ${m.total}`); }
  const summary = ['POOPY MONTHLY POOP COUNTER', `Username: ${req.session.username}`, `Selected period (UTC): ${dates[0].toISOString()} to ${dates[1].toISOString()}`, `Total entries: ${logs.length}`, ''];
  for (const [year, lines] of grouped) summary.push(`Year: ${year}`, ...lines, '');
  const details = ['DETAILED LOGS', ...logs.map((r,i)=>[
    `${i+1}. ${new Date(r.logged_at).toISOString()}`, `Difficulty: ${r.difficulty ?? 'Not provided'}`,
    `Duration: ${r.duration ?? 'Not provided'}`, `Consistency: ${r.consistency ?? 'Not provided'}`, `Notes: ${r.notes ?? ''}`
  ].join('\n'))];
  res.setHeader('Content-Type','text/plain; charset=utf-8');
  res.setHeader('Content-Disposition','attachment; filename="poopy-monthly-summary.txt"');
  res.send([...summary, ...details].join('\n'));
});
app.get('/api/export.xlsx', auth, async (req,res) => {
  let dates; try { dates=exportQueryDates(req); } catch(e) { return res.status(400).json({error:e.message}); }
  const { logs, months } = await fetchExportData(req.session.userId, dates);
  const workbook = new ExcelJS.Workbook(); workbook.creator='Poopy'; workbook.created=new Date();
  const summary = workbook.addWorksheet('Monthly summary');
  summary.columns=[{header:'Year',key:'year',width:12},{header:'Month',key:'month',width:18},{header:'Poop count',key:'total',width:16}];
  summary.getRow(1).font={bold:true};
  months.forEach(m=>summary.addRow({year:m.year,month:m.monthName,total:m.total}));
  summary.addRow({year:'TOTAL',month:'Selected period',total:logs.length});
  summary.views=[{state:'frozen',ySplit:1}];
  const sheet=workbook.addWorksheet('Detailed logs');
  sheet.columns=[{header:'Date and time (UTC)',key:'logged_at',width:26},{header:'Difficulty (1-10)',key:'difficulty',width:18},{header:'Duration',key:'duration',width:16},{header:'Consistency',key:'consistency',width:16},{header:'Notes',key:'notes',width:48}];
  sheet.getRow(1).font={bold:true};
  logs.forEach(r=>sheet.addRow({logged_at:new Date(r.logged_at).toISOString(),difficulty:r.difficulty,duration:r.duration,consistency:r.consistency,notes:r.notes}));
  sheet.views=[{state:'frozen',ySplit:1}];
  const buffer=await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition','attachment; filename="poopy-monthly-summary.xlsx"');
  res.send(Buffer.from(buffer));
});

app.use(express.static(path.join(__dirname, "public"), { maxAge: production ? "1h" : 0 }));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
initDb().then(() => {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Poopy listening on ${port}`));
}).catch(err => { console.error("Database initialization failed", err); process.exit(1); });
