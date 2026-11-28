require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");
const { securityHeaders, corsPolicy } = require("./middleware/security");

const app = express();

// Render מעביר כל בקשה דרך proxy אחד. בלי ההגדרה הזו req.ip הוא הכתובת
// של ה-proxy, וכל המשתמשים היו חולקים מונה אחד בהגבלת הקצב.
// בפיתוח מקומי אין proxy, ולכן לא סומכים על הכותרת X-Forwarded-For —
// אחרת כל אחד היה יכול לזייף אותה ולעקוף את ההגבלה.
app.set("trust proxy", process.env.NODE_ENV === "production" ? 1 : false);
app.disable("x-powered-by");

app.use(securityHeaders());
app.use(corsPolicy());

// הגיבוי מחובר לפני ה-parser הכללי, כי יש לו parser משלו עם תקרה גבוהה יותר
app.use("/api/backup", require("./routes/backupRoutes"));

// 100KB היא ברירת המחדל של Express. כתובה כאן במפורש כדי שהתקרה תהיה
// החלטה גלויה ולא ברירת מחדל שאף אחד לא יודע עליה.
app.use(express.json({ limit: "100kb" }));

// מנוע השכר משותף ללקוח: אותו קובץ בדיוק, עטוף כך שירוץ בדפדפן תחת
// window.SalaryEngine. עד כאן ללקוח היה מנוע משלו עם 40 ₪ קבועים בקוד,
// והוא התעלם מתנאי מקום העבודה. ככה יש מקור אמת אחד.
const salarySrc = fs.readFileSync(path.join(__dirname, "services", "salary.js"), "utf8");
app.get("/salary.js", (req, res) => {
  res.type("application/javascript").send(
    `window.SalaryEngine=(function(){var module={exports:{}};\n${salarySrc}\nreturn module.exports;})();`
  );
});

// הגשת הלקוח (public/index.html) מאותו מקור כמו ה-API
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/workdays", require("./routes/workdayRoutes"));
app.use("/api/expenses", require("./routes/expenseRoutes"));
app.use("/api/documents", require("./routes/documentRoutes"));
app.use("/api/jobs", require("./routes/jobRoutes"));
app.use("/api/leave", require("./routes/leaveRoutes"));
app.use("/api/tax", require("./routes/taxRoutes"));

// טיפול בנתיב לא קיים
app.use((req, res) => res.status(404).json({ error: "לא נמצא" }));

// טיפול בשגיאות.
// שגיאות 4xx הן טעות של הלקוח, למשל JSON שבור או גוף גדול מדי. בעבר כולן
// חזרו כ-500, מה שנראה כמו באג בשרת והסתיר מהלקוח מה לא בסדר.
const CLIENT_ERRORS = {
  "entity.parse.failed": "גוף הבקשה אינו JSON תקין",
  "entity.too.large": "הבקשה גדולה מדי",
};
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode;
  if (status >= 400 && status < 500) {
    return res.status(status).json({ error: CLIENT_ERRORS[err.type] || "בקשה לא תקינה" });
  }
  console.error(err);
  res.status(500).json({ error: "שגיאת שרת" });
});

module.exports = app;
