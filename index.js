require("dotenv").config();
const express = require("express");
const nunjucks = require("nunjucks");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const bcrypt = require("bcryptjs");
const path = require("path");
const fs = require("fs");
const { nanoid } = require("nanoid");
const { MongoClient } = require("mongodb");
const PDFDocument = require("pdfkit");
const { marked } = require("marked");
const passport = require("passport");
const GoogleStrategy = require("passport-google-oauth20").Strategy;
const GitHubStrategy = require("passport-github2").Strategy;

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/skillnotes";
const SESSION_SECRET = process.env.SESSION_SECRET || "skillnotes-dev-secret";
const IS_PROD = process.env.NODE_ENV === "production";
const BASE_URL =
  process.env.BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : `http://localhost:${PORT}`);

const DAY = 24 * 3600 * 1000;
const FILTERS = { "1month": 30 * DAY, "3months": 90 * DAY, alltime: null };
const PAGE_SIZE = 20;

const PDF_FONT_PATH = path.join(__dirname, "assets", "DejaVuSans.ttf");
const PDF_FONT_EXISTS = fs.existsSync(PDF_FONT_PATH);
console.log("PDF font:", PDF_FONT_PATH, "exists:", PDF_FONT_EXISTS);

/* ---------- Кэш MongoDB с логированием ---------- */
let cachedDb = null;
async function getDb() {
  if (cachedDb) return cachedDb;

  try {
    if (!MONGODB_URI) {
      throw new Error("MONGODB_URI is not set in environment variables");
    }

    if (!globalThis._mongoClientPromise) {
      console.log("[MongoDB] Connecting to:", MONGODB_URI.replace(/\/\/.*@/, "//***@"));
      const client = new MongoClient(MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
      });
      globalThis._mongoClientPromise = client.connect();
    }

    const client = await globalThis._mongoClientPromise;
    cachedDb = client.db("skillnotes");
    console.log("[MongoDB] Connected, db:", cachedDb.databaseName);
    return cachedDb;
  } catch (err) {
    console.error("[MongoDB] Connection failed:", err.message);
    globalThis._mongoClientPromise = null;
    cachedDb = null;
    throw err;
  }
}

/* ---------- Общая тестовая заметка (C1) ---------- */
async function createStarterNote(db, username) {
  await db.collection("notes").insertOne({
    _id: nanoid(),
    userId: username,
    title: "Добро пожаловать в SkillNotes!",
    text: "# Привет!\n\nЭто ваша первая заметка. Отредактируйте или удалите её.",
    archived: false,
    createdAt: new Date(),
  });
}

/* ---------- Шаблоны ---------- */
nunjucks.configure(path.join(__dirname, "views"), {
  autoescape: true,
  express: app,
});
app.set("view engine", "njk");
app.set("trust proxy", 1);

/* ---------- Middleware ---------- */
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    proxy: true,
    store: MongoStore.create({
      mongoUrl: MONGODB_URI,
      dbName: "skillnotes",
      collectionName: "sessions",
      ttl: 7 * 24 * 3600,
    }),
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: IS_PROD,
      maxAge: 7 * 24 * 3600 * 1000,
    },
  })
);

app.use(passport.initialize());
app.use(passport.session());
passport.serializeUser((user, done) => done(null, user.username));
passport.deserializeUser((username, done) => done(null, { username }));

/* ---------- OAuth: Google ---------- */
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: `${BASE_URL}/auth/google/callback`,
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          const db = await getDb();
          const email = profile.emails && profile.emails[0] && profile.emails[0].value;
          const username = email || `google_${profile.id}`;
          let user = await db.collection("users").findOne({ username });
          if (!user) {
            await db.collection("users").insertOne({
              username, passwordHash: null, provider: "google", createdAt: new Date(),
            });
            await createStarterNote(db, username);
            user = { username };
          }
          done(null, { username: user.username });
        } catch (e) {
          console.error("[OAuth Google] error:", e.message);
          done(e, null);
        }
      }
    )
  );
}

/* ---------- OAuth: GitHub ---------- */
if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
  passport.use(
    new GitHubStrategy(
      {
        clientID: process.env.GITHUB_CLIENT_ID,
        clientSecret: process.env.GITHUB_CLIENT_SECRET,
        callbackURL: `${BASE_URL}/auth/github/callback`,
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          const db = await getDb();
          const email = profile.emails && profile.emails[0] && profile.emails[0].value;
          const username = email || profile.username || `github_${profile.id}`;
          let user = await db.collection("users").findOne({ username });
          if (!user) {
            await db.collection("users").insertOne({
              username, passwordHash: null, provider: "github", githubId: profile.id, createdAt: new Date(),
            });
            await createStarterNote(db, username);
            user = { username };
          }
          done(null, { username: user.username });
        } catch (e) {
          console.error("[OAuth GitHub] error:", e.message);
          done(e, null);
        }
      }
    )
  );
}

/* ---------- Хелперы ---------- */
function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (req.path.startsWith("/api")) return res.status(401).json({ error: "Unauthorized" });
  return res.redirect("/");
}
function extractDoc(result) {
  if (!result) return null;
  if (Object.prototype.hasOwnProperty.call(result, "value")) return result.value;
  return result;
}
function toClient(note) {
  if (!note) return note;
  return {
    ...note,
    id: note._id,
    isArchived: !!note.archived,
    html: marked.parse(note.text || ""),
    createdAt: note.createdAt || new Date().toISOString(),
  };
}
function escapeRegex(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function makeHighlights(title, search) {
  if (!search || !search.trim()) return undefined;
  const re = new RegExp(escapeRegex(search.trim()), "ig");
  return title.replace(re, (m) => `<mark>${m}</mark>`);
}

/* ---------- Health-check ---------- */
app.get("/healthz", async (req, res) => {
  try {
    const db = await getDb();
    await db.command({ ping: 1 });
    res.json({ status: "ok", db: "connected" });
  } catch (err) {
    console.error("[healthz] DB failed:", err.message);
    res.status(500).json({ status: "error", db: "failed", error: err.message });
  }
});

/* ---------- Страницы ---------- */
app.get("/", (req, res) => {
  if (req.session.user) return res.redirect("/dashboard");
  res.render("index", { authError: null });
});
app.get(["/dashboard", "/dashboard/*", "/note", "/note/*"], requireAuth, (req, res) => {
  res.render("dashboard", { user: req.session.user, username: req.session.user });
});

/* ---------- Регистрация/вход ---------- */
app.post("/signup", async (req, res) => {
  try {
    const db = await getDb();
    const name = (req.body.username || "").trim();
    const password = req.body.password || "";
    if (!name || !password) return res.render("index", { authError: "Введите логин и пароль" });
    if (name.length < 3) return res.render("index", { authError: "Логин — минимум 3 символа" });
    if (password.length < 4) return res.render("index", { authError: "Пароль — минимум 4 символа" });
    const exists = await db.collection("users").findOne({ username: name });
    if (exists) return res.render("index", { authError: "Пользователь уже существует" });
    const passwordHash = await bcrypt.hash(password, 10);
    await db.collection("users").insertOne({ username: name, passwordHash, createdAt: new Date() });
    await createStarterNote(db, name);
    req.session.user = name;
    res.redirect("/dashboard");
  } catch (e) {
    console.error("signup error:", e);
    res.render("index", { authError: "Ошибка регистрации" });
  }
});

app.post("/login", async (req, res) => {
  try {
    const db = await getDb();
    const name = (req.body.username || "").trim();
    const password = req.body.password || "";
    const user = await db.collection("users").findOne({ username: name });
    if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.render("index", { authError: "Неверный логин или пароль" });
    }
    req.session.user = name;
    res.redirect("/dashboard");
  } catch (e) {
    console.error("login error:", e);
    res.render("index", { authError: "Ошибка входа" });
  }
});

/* ---------- OAuth роуты ---------- */
app.get("/auth/google", passport.authenticate("google", { scope: ["profile", "email"] }));
app.get("/auth/google/callback", passport.authenticate("google", { failureRedirect: "/" }), (req, res) => {
  req.session.user = req.user.username; res.redirect("/dashboard");
});
app.get("/auth/github", passport.authenticate("github", { scope: ["user:email"] }));
app.get("/auth/github/callback", passport.authenticate("github", { failureRedirect: "/" }), (req, res) => {
  req.session.user = req.user.username; res.redirect("/dashboard");
});

/* ---------- Логаут ---------- */
app.post("/logout", requireAuth, (req, res) => req.session.destroy(() => res.redirect("/")));
app.get("/logout", requireAuth, (req, res) => req.session.destroy(() => res.redirect("/")));

/* ---------- API ---------- */
app.get("/api/notes", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const { filter = "1month", page = "1", search = "" } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const query = { userId: req.session.user };
    if (filter === "archive") query.archived = true;
    else {
      query.archived = false;
      const span = FILTERS[filter];
      if (span) query.createdAt = { $gte: new Date(Date.now() - span) };
    }
    const s = (search || "").trim();
    if (s) query.title = { $regex: escapeRegex(s), $options: "i" };
    const collection = db.collection("notes");
    const total = await collection.countDocuments(query);
    const items = await collection.find(query).sort({ createdAt: -1 })
      .skip((pageNum - 1) * PAGE_SIZE).limit(PAGE_SIZE).toArray();
    res.json({
      data: items.map((n) => { const c = toClient(n); if (s) c.highlights = makeHighlights(n.title, s); return c; }),
      hasMore: pageNum * PAGE_SIZE < total,
    });
  } catch (e) {
    console.error("GET /api/notes:", e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

app.delete("/api/notes/archive/all", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    await db.collection("notes").deleteMany({ userId: req.session.user, archived: true });
    res.status(204).end();
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

app.get("/api/notes/:id/pdf", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const note = await db.collection("notes").findOne({ _id: req.params.id, userId: req.session.user });
    if (!note) return res.status(404).json({ error: "Note not found" });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="note-${note._id}.pdf"`);
    const doc = new PDFDocument({ margin: 50 });
    if (PDF_FONT_EXISTS) doc.font(PDF_FONT_PATH);
    doc.pipe(res);
    doc.fontSize(20).text(note.title || "", { underline: true });
    doc.moveDown();
    for (const raw of String(note.text || "").split("\n")) {
      const line = raw.replace(/\s+$/, "");
      if (/^###\s+/.test(line)) doc.moveDown(0.5).fontSize(14).text(line.replace(/^###\s+/, ""));
      else if (/^##\s+/.test(line)) doc.moveDown(0.5).fontSize(16).text(line.replace(/^##\s+/, ""));
      else if (/^#\s+/.test(line)) doc.moveDown(0.5).fontSize(18).text(line.replace(/^#\s+/, ""));
      else if (/^[-*]\s+/.test(line)) doc.fontSize(12).text("• " + line.replace(/^[-*]\s+/, ""), { indent: 12 });
      else doc.fontSize(12).text(line);
    }
    doc.end();
  } catch (e) {
    console.error("PDF error:", e);
    if (!res.headersSent) res.status(500).json({ error: "Internal error", detail: e.message }); else res.end();
  }
});

app.get("/api/notes/:id", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const note = await db.collection("notes").findOne({ _id: req.params.id, userId: req.session.user });
    if (!note) return res.status(404).json({ error: "Note not found" });
    res.json(toClient(note));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

app.post("/api/notes", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const title = (req.body.title || "").trim();
    const text = req.body.text || "";
    if (!title) return res.status(400).json({ error: "Заголовок обязателен" });
    const note = { _id: nanoid(), userId: req.session.user, title, text, archived: false, createdAt: new Date() };
    await db.collection("notes").insertOne(note);
    res.status(201).json(toClient(note));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

app.put("/api/notes/:id", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const update = {};
    if (req.body.title !== undefined) {
      const title = String(req.body.title).trim();
      if (!title) return res.status(400).json({ error: "Заголовок обязателен" });
      update.title = title;
    }
    if (req.body.text !== undefined) update.text = req.body.text;
    const result = await db.collection("notes").findOneAndUpdate(
      { _id: req.params.id, userId: req.session.user }, { $set: update }, { returnDocument: "after" }
    );
    const updated = extractDoc(result);
    if (!updated) return res.status(404).json({ error: "Note not found" });
    res.json(toClient(updated));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

app.post("/api/notes/:id/archive", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const result = await db.collection("notes").findOneAndUpdate(
      { _id: req.params.id, userId: req.session.user }, { $set: { archived: true } }, { returnDocument: "after" }
    );
    const updated = extractDoc(result);
    if (!updated) return res.status(404).json({ error: "Note not found" });
    res.json(toClient(updated));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

app.post("/api/notes/:id/restore", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const result = await db.collection("notes").findOneAndUpdate(
      { _id: req.params.id, userId: req.session.user }, { $set: { archived: false } }, { returnDocument: "after" }
    );
    const updated = extractDoc(result);
    if (!updated) return res.status(404).json({ error: "Note not found" });
    res.json(toClient(updated));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

app.delete("/api/notes/:id", requireAuth, async (req, res) => {
  try {
    const db = await getDb();
    const note = await db.collection("notes").findOne({ _id: req.params.id, userId: req.session.user });
    if (!note) return res.status(404).json({ error: "Note not found" });
    if (!note.archived) return res.status(400).json({ error: "Сначала архивируйте заметку" });
    await db.collection("notes").deleteOne({ _id: req.params.id });
    res.status(204).end();
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Internal error", detail: e.message });
  }
});

/* ---------- 404 ---------- */
app.use("/api", (req, res) => res.status(404).json({ error: "API route not found" }));
app.use((req, res) => res.status(404).send("404 Not Found"));

/* ---------- Глобальный обработчик ошибок ---------- */
app.use((err, req, res, next) => {
  console.error("[Express error]", err.message, err.stack);
  if (res.headersSent) return next(err);
  res.status(500).json({
    error: "Internal error",
    detail: process.env.NODE_ENV === "production" ? undefined : err.message,
  });
});

/* ---------- Старт ---------- */
(async () => {
  try {
    const db = await getDb();
    await db.collection("users").createIndex({ username: 1 }, { unique: true });
    await db.collection("notes").createIndex({ userId: 1, archived: 1, createdAt: -1 });
    if (require.main === module) {
      app.listen(PORT, () => console.log(`SkillNotes: http://localhost:${PORT}`));
    }
  } catch (e) {
    console.error("Failed to start:", e);
    if (require.main === module) process.exit(1);
  }
})();

module.exports = app;
