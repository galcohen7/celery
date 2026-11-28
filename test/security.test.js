// בדיקות שכבת ההקשחה: כותרות אבטחה, CORS, בדיקת קלט, הגבלת קצב
// וטיפול בשגיאות לקוח.
//
// כל הבקשות כאן נעצרות לפני שהן מגיעות למסד (בדיקת קלט, הגבלת קצב,
// אימות), ולכן הבדיקות רצות בלי מסד אמיתי.
process.env.JWT_SECRET ||= "test-secret";

const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const app = require("../src/app");
const { inlineScriptHashes, allowedOrigins } = require("../src/middleware/security");
const schemas = require("../src/validation/schemas");

let srv, base;
before(() => {
  srv = app.listen(0);
  base = `http://localhost:${srv.address().port}`;
});
after(() => srv.close());

const post = (p, body, headers = {}) =>
  fetch(base + p, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

// ---------- כותרות ----------

test("הדף הראשי מוגש עם CSP שמתיר רק את הסקריפט המוטמע שלנו", async () => {
  const res = await fetch(base + "/");
  const csp = res.headers.get("content-security-policy");
  assert.ok(csp, "חסרה כותרת CSP");
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(csp), "script-src לא אמור להתיר unsafe-inline");
  assert.match(csp, /frame-ancestors 'none'/);

  // ה-hash בכותרת חייב להתאים בדיוק לסקריפט שבדף, אחרת הדפדפן יחסום אותו
  const html = await res.text();
  const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const digest = crypto.createHash("sha256").update(inline, "utf8").digest("base64");
  assert.ok(csp.includes(`'sha256-${digest}'`), "ה-hash בכותרת לא תואם לסקריפט בדף");
});

test("inlineScriptHashes מתעלם מסקריפטים חיצוניים", () => {
  const tmp = path.join(require("os").tmpdir(), `celery-csp-${process.pid}.html`);
  fs.writeFileSync(tmp, '<script src="/a.js"></script><script>x=1</script>');
  const hashes = inlineScriptHashes(tmp);
  fs.unlinkSync(tmp);
  assert.equal(hashes.length, 1);
  assert.deepEqual(inlineScriptHashes("/no/such/file.html"), []);
});

test("השרת לא חושף שהוא רץ על Express", async () => {
  const res = await fetch(base + "/api/health");
  assert.equal(res.headers.get("x-powered-by"), null);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

// ---------- CORS ----------

test("אתר זר לא מקבל הרשאת CORS כברירת מחדל", async () => {
  const res = await fetch(base + "/api/health", { headers: { Origin: "https://evil.example" } });
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("CORS_ORIGINS מפוצל לרשימה נקייה", () => {
  const prev = process.env.CORS_ORIGINS;
  process.env.CORS_ORIGINS = " https://a.example/ , https://b.example,, ";
  assert.deepEqual(allowedOrigins(), ["https://a.example", "https://b.example"]);
  process.env.CORS_ORIGINS = prev ?? "";
});

// ---------- בדיקת קלט ----------

test("JSON שבור מחזיר 400 ולא 500", async () => {
  const res = await post("/api/auth/forgot-password", "{not json");
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /JSON/);
});

test("אימייל שהוא אובייקט במקום מחרוזת נעצר בכניסה עם 400", async () => {
  // בלי הסכימה, האובייקט היה מגיע ל-Prisma ונכשל שם כשגיאת שרת
  const res = await post("/api/auth/forgot-password", { email: { contains: "" } });
  assert.equal(res.status, 400);
});

test("שכר יומי עשרוני מעוגל לשקל שלם, ושכר שלילי נדחה", () => {
  const ok = schemas.workdayUpsert.parse({ date: "2026-08-07", salary: 460.5 });
  assert.equal(ok.salary, 461);
  assert.equal(schemas.workdayUpsert.safeParse({ date: "2026-08-07", salary: -1 }).success, false);
  assert.equal(schemas.workdayUpsert.safeParse({ date: "2026-08-07", start: "9:00" }).success, false);
});

test("סיסמה חדשה ארוכה מ-72 תווים נדחית (התקרה של bcrypt)", () => {
  const r = schemas.register.safeParse({ name: "גל", email: "a@b.co", password: "a".repeat(73) });
  assert.equal(r.success, false);
});

test("שדות שלא הוגדרו בסכימה לא מגיעים ל-controller", () => {
  const r = schemas.login.parse({ email: "a@b.co", password: "x", isAdmin: true });
  assert.deepEqual(Object.keys(r).sort(), ["email", "password"]);
});

// ---------- אימות ----------

test("הגיבוי דורש התחברות", async () => {
  assert.equal((await fetch(base + "/api/backup")).status, 401);
});

test("שחזור עם קובץ שאינו גיבוי נדחה לפני שנוגעים במסד", async () => {
  const token = jwt.sign({ userId: 1 }, process.env.JWT_SECRET);
  const res = await post("/api/backup/restore", { hello: "world" }, { Authorization: `Bearer ${token}` });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /קובץ הגיבוי לא תקין/);
});

// ---------- הגבלת קצב ----------
// אחרונה בקובץ בכוונה: היא ממצה את המכסה של /login לכתובת הזו.

test("אחרי 10 ניסיונות התחברות, הבקשה ה-11 נחסמת עם 429", async () => {
  // גוף לא תקין: הבקשות נספרות ונעצרות בבדיקת הקלט, בלי להגיע למסד
  for (let i = 0; i < 10; i++) {
    const res = await post("/api/auth/login", {});
    assert.equal(res.status, 400, `ניסיון ${i + 1}`);
  }
  const blocked = await post("/api/auth/login", {});
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /יותר מדי ניסיונות/);
  assert.ok(blocked.headers.get("ratelimit"), "חסרה כותרת RateLimit");
});
