// שכבת ההקשחה של השרת: כותרות אבטחה, CORS והגבלת קצב.
//
// הכל מרוכז כאן ולא מפוזר ב-app.js, כדי שאפשר יהיה לראות במקום אחד
// מה בדיוק השרת אוכף, ולמה.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const helmet = require("helmet");
const cors = require("cors");
const { rateLimit } = require("express-rate-limit");

const isProd = () => process.env.NODE_ENV === "production";

// ---------- Content-Security-Policy ----------
//
// הלקוח הוא קובץ HTML יחיד עם בלוק <script> מוטמע. הדרך הקלה הייתה
// 'unsafe-inline', אבל היא מבטלת את כל ההגנה מ-XSS: כל סקריפט שתוקף
// מצליח להזריק לדף ירוץ. במקום זה מחשבים hash של כל סקריפט מוטמע
// בעליית השרת ומתירים רק אותו. סקריפט מוזרק לא יתאים ל-hash ולא ירוץ.
//
// ה-hash מחושב מחדש בכל עליית שרת, כך ששינוי ב-index.html לא דורש
// עדכון ידני כאן.
function inlineScriptHashes(htmlPath) {
  let html;
  try {
    html = fs.readFileSync(htmlPath, "utf8");
  } catch {
    return [];
  }
  const hashes = [];
  // רק <script> בלי src. התוכן נלקח בדיוק כפי שהוא, בייט אחר בייט —
  // הדפדפן מחשב את ה-hash על אותו טקסט בדיוק.
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const digest = crypto.createHash("sha256").update(m[1], "utf8").digest("base64");
    hashes.push(`'sha256-${digest}'`);
  }
  return hashes;
}

function securityHeaders({ htmlPath = path.join(__dirname, "..", "..", "public", "index.html") } = {}) {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...inlineScriptHashes(htmlPath)],
        // style נשאר 'unsafe-inline': יש בלקוח עשרות מאפייני style.
        // הסיכון כאן קטן בהרבה — CSS לא מריץ קוד.
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        manifestSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        // אף אתר לא יכול להטמיע את האפליקציה ב-iframe (הגנה מ-clickjacking)
        frameAncestors: ["'none'"],
        // בפיתוח רצים על http://localhost — שדרוג ל-https היה שובר את זה
        upgradeInsecureRequests: isProd() ? [] : null,
      },
    },
  });
}

// ---------- CORS ----------
//
// הלקוח מוגש מאותו מקור כמו ה-API, ובקשות מאותו מקור לא צריכות CORS
// בכלל. לכן ברירת המחדל היא לא להתיר אף מקור זר. בעבר היה כאן cors()
// בלי הגדרות, שמתיר לכל אתר באינטרנט לקרוא ל-API.
// מקור נוסף (למשל אפליקציית מובייל עתידית) מוסיפים ב-CORS_ORIGINS,
// כרשימה מופרדת בפסיקים.
function allowedOrigins() {
  return String(process.env.CORS_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

function corsPolicy() {
  const list = allowedOrigins();
  return cors({
    origin: list.length ? list : false,
    methods: ["GET", "POST", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });
}

// ---------- הגבלת קצב ----------
//
// המונה נשמר בזיכרון של התהליך. זה מספיק כל עוד רץ מופע אחד (כמו היום
// ב-Render). במעבר לכמה מופעים צריך מונה משותף, למשל Redis — אחרת כל
// מופע סופר בנפרד והמגבלה בפועל מוכפלת.
const MINUTE = 60 * 1000;

function limiter({ windowMs, limit, error, keyGenerator }) {
  return rateLimit({
    windowMs,
    limit,
    // ברירת המחדל של הספרייה היא לפי IP; מחליפים רק כשהוגדר אחרת
    ...(keyGenerator && { keyGenerator }),
    standardHeaders: "draft-8", // כותרת RateLimit שהלקוח יכול לקרוא
    legacyHeaders: false,
    message: { error },
  });
}

// ניחוש סיסמאות: 10 ניסיונות ל-15 דקות מכל כתובת IP.
const loginLimiter = limiter({
  windowMs: 15 * MINUTE,
  limit: 10,
  error: "יותר מדי ניסיונות התחברות. נסה שוב בעוד כמה דקות.",
});

// הרשמה המונית של חשבונות מזויפים.
const registerLimiter = limiter({
  windowMs: 60 * MINUTE,
  limit: 5,
  error: "יותר מדי הרשמות מהכתובת הזו. נסה שוב מאוחר יותר.",
});

// איפוס סיסמה שולח מייל אמיתי. בלי הגבלה, הטופס הופך לכלי להפצצת
// תיבות דואר זרות. (יש גם הגבלה לכל חשבון ב-authController — זו שכבה
// נוספת לכל כתובת IP, שמונעת מעבר על הרבה חשבונות שונים.)
const passwordResetLimiter = limiter({
  windowMs: 15 * MINUTE,
  limit: 5,
  error: "יותר מדי בקשות איפוס. נסה שוב בעוד כמה דקות.",
});

// ניתוח מסמך עולה כסף אמיתי בקריאה ל-Claude API. המגבלה היא לכל
// משתמש ולא לכל IP, כי הנתיבים האלה דורשים התחברות — וכך משתמש אחד
// לא יכול לרוקן את יתרת הקרדיט. חייב לרוץ אחרי middleware האימות.
const aiLimiter = limiter({
  windowMs: 60 * MINUTE,
  limit: 20,
  error: "הגעת למגבלת ניתוחי המסמכים לשעה. נסה שוב מאוחר יותר.",
  keyGenerator: (req) => `user:${req.userId}`,
});

module.exports = {
  securityHeaders,
  corsPolicy,
  inlineScriptHashes,
  allowedOrigins,
  loginLimiter,
  registerLimiter,
  passwordResetLimiter,
  aiLimiter,
};
