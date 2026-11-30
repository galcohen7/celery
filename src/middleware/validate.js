// בדיקת גוף הבקשה מול סכימת zod, לפני שהוא מגיע ל-controller.
//
// למה לא מספיקות הבדיקות הידניות שכבר יש ב-controllers: הן בודקות ערכים,
// אבל מניחות שהטיפוסים נכונים. גוף JSON יכול להכיל כל דבר — למשל
// { "email": { "contains": "" } } במקום מחרוזת. אובייקט כזה מגיע ל-Prisma,
// נכשל שם, וחוזר למשתמש כשגיאת שרת 500 במקום כ-400. הסכימה עוצרת אותו
// בכניסה ומחזירה הודעה ברורה.
//
// הגוף שעבר בדיקה מחליף את req.body, כך שה-controller מקבל רק את
// השדות שהוגדרו בסכימה, בטיפוסים הנכונים.

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      // ההודעה הראשונה מספיקה: הלקוח מציג שגיאה אחת בכל פעם
      const issue = result.error.issues[0];
      return res.status(400).json({ error: issue?.message || "בקשה לא תקינה" });
    }
    req.body = result.data;
    next();
  };
}

module.exports = { validateBody };
