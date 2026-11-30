const prisma = require("../config/db");
const { backupSchema, exportUserData, restoreUserData } = require("../services/backup");

// שחזור של כמה אלפי שורות מול מסד בענן לוקח יותר מברירת המחדל של
// Prisma לטרנזקציה (5 שניות). תקרה של דקה עדיין מונעת טרנזקציה שנתקעת
// ומחזיקה נעילות לנצח.
const RESTORE_TIMEOUT_MS = 60_000;

// GET /api/backup — כל הנתונים של המשתמש המחובר כקובץ JSON אחד
async function exportBackup(req, res) {
  const backup = await exportUserData(prisma, req.userId);
  res.json(backup);
}

// POST /api/backup/restore — מחליף את כל הנתונים בתוכן הקובץ.
// הלקוח מבקש אישור מפורש לפני הקריאה, כי הפעולה מוחקת את הקיים.
async function restoreBackup(req, res) {
  const parsed = backupSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path?.length ? ` (${issue.path.join(".")})` : "";
    return res.status(400).json({ error: `קובץ הגיבוי לא תקין${where}: ${issue?.message || ""}`.trim() });
  }

  const restored = await prisma.$transaction((tx) => restoreUserData(tx, req.userId, parsed.data), {
    timeout: RESTORE_TIMEOUT_MS,
  });
  res.json({ ok: true, restored });
}

module.exports = { exportBackup, restoreBackup };
