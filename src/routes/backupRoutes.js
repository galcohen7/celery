const express = require("express");
const ah = require("../utils/asyncHandler");
const auth = require("../middleware/auth");
const c = require("../controllers/backupController");

const router = express.Router();

// קובץ גיבוי גדול בהרבה מבקשה רגילה, ולכן לנתיב הזה יש parser משלו עם
// תקרה של 5MB. בשאר ה-API התקרה נשארת 100KB. הנתב הזה מחובר ב-app.js
// **לפני** ה-parser הכללי, אחרת הכללי היה דוחה את הקובץ ראשון.
const bigJson = express.json({ limit: "5mb" });

router.use(auth);

router.get("/", ah(c.exportBackup));
router.post("/restore", bigJson, ah(c.restoreBackup));

module.exports = router;
