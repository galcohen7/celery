// סכימות zod לגוף הבקשות.
//
// חלוקת התפקידים: הסכימה בודקת **צורה וטיפוסים** (מחרוזת, מספר, אורך
// מקסימלי). הכללים העסקיים, כמו כלל הסיסמה או שם חובה בהרשמה, נשארים
// ב-controller, כדי שיהיה להם מקור אמת אחד ולא שניים.

const { z } = require("zod");

// ---------- שדות משותפים ----------

const email = z
  .string({ error: "יש להזין אימייל" })
  .trim()
  .min(1, "יש להזין אימייל")
  .max(254, "אימייל ארוך מדי");

// bcrypt משתמש רק ב-72 הבייטים הראשונים של הסיסמה. בלי תקרה, שתי
// סיסמאות שונות שמתחילות באותם 72 תווים היו נחשבות זהות. כלל הסיסמה
// מתיר ASCII בלבד, כך ש-72 תווים הם בדיוק 72 בייטים.
const newPassword = z
  .string({ error: "יש להזין סיסמה" })
  .max(72, "הסיסמה ארוכה מ-72 תווים");

// בהתחברות התקרה נדיבה יותר: היא רק חוסמת גוף ענק שנועד להעמיס על
// bcrypt, ולא נועלת אף משתמש קיים.
const anyPassword = z
  .string({ error: "יש להזין סיסמה" })
  .min(1, "יש להזין סיסמה")
  .max(200, "סיסמה ארוכה מדי");

const nameField = z.string({ error: "שם לא תקין" }).max(100, "שם ארוך מדי");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// 24:00 מותר כשעת סיום של משמרת שמסתיימת בחצות
const TIME_RE = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

const date = z.string({ error: "תאריך לא תקין" }).regex(DATE_RE, "תאריך לא תקין");

// שעה ריקה או חסרה פירושה "שעת ברירת המחדל של מקום העבודה"
const optionalTime = z
  .union([z.literal(""), z.string().regex(TIME_RE, "שעה לא תקינה, הפורמט הוא HH:MM")], {
    error: "שעה לא תקינה",
  })
  .nullish();

// מזהה מספרי שיכול להגיע גם כמחרוזת (למשל מ-query string או מ-select)
const id = z
  .union([z.number(), z.string().regex(/^\d+$/, "מזהה לא תקין")], { error: "מזהה לא תקין" })
  .transform(Number)
  .pipe(z.number().int().positive("מזהה לא תקין"));

// ---------- אימות ----------

const register = z.object({
  name: nameField.optional(),
  firstName: nameField.optional(),
  lastName: nameField.nullish(),
  email,
  password: newPassword,
});

const login = z.object({ email, password: anyPassword });

const forgotPassword = z.object({ email });

const resetPassword = z.object({
  token: z.string({ error: "חסר קוד איפוס" }).trim().min(1, "חסר קוד איפוס").max(200, "קוד איפוס לא תקין"),
  password: newPassword,
});

// ---------- ימי עבודה ----------

// שכר יומי. העמודה במסד היא Int (שקלים שלמים), ולכן מעגלים כאן.
// בלי העיגול, שכר ידני כמו 460.5 היה מגיע ל-Prisma ונכשל כשגיאת שרת.
const salary = z
  .union([z.number(), z.string().trim().regex(/^\d+(\.\d+)?$/, "שכר לא תקין")], { error: "שכר לא תקין" })
  .transform(Number)
  .pipe(
    z
      .number()
      .finite("שכר לא תקין")
      .min(0, "השכר לא יכול להיות שלילי")
      .max(100000, "השכר גבוה מהסביר ליום אחד")
  )
  .transform(Math.round)
  .nullish();

const workdayUpsert = z.object({
  date,
  start: optionalTime,
  end: optionalTime,
  salary,
  jobId: id.nullish(),
  isHoliday: z.boolean({ error: "ערך חג לא תקין" }).optional(),
});

module.exports = {
  register,
  login,
  forgotPassword,
  resetPassword,
  workdayUpsert,
  // חשופים לשימוש חוזר בסכימת הגיבוי
  fields: { email, date, optionalTime, id, DATE_RE, TIME_RE },
};
