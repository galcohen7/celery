// גיבוי ושחזור מלאים של כל נתוני המשתמש.
//
// הגיבוי הקודם רץ בלקוח וכיסה רק ימי עבודה, בלי מקום העבודה שלהם.
// בשחזור, כל הימים נכנסו למקום העבודה הפעיל — גם ימים של מקום אחר.
// כאן הגיבוי כולל הכל: מקומות עבודה, ימים, הוצאות, פרופיל מס, תלושים
// ושורות עו״ש.
//
// שתי בעיות שהקובץ הזה פותר:
//
// 1. **מזהים.** במסד, יום עבודה מצביע על מקום עבודה לפי id. בשחזור נוצרות
//    שורות חדשות עם id חדש, ולכן הקובץ לא שומר id אלא ref — מזהה מקומי
//    בתוך הקובץ. בשחזור בונים טבלת המרה מ-ref ל-id החדש.
//
// 2. **אטומיות.** השחזור מחליף את כל הנתונים הקיימים. אם הוא נכשל באמצע,
//    המשתמש לא יכול להישאר עם חצי מהנתונים. לכן הכל רץ בתוך טרנזקציה
//    אחת: או שהכל נכנס, או ששום דבר לא השתנה.
//
// מה **לא** נכנס לגיבוי: סיסמה, קודי איפוס ופרטי חשבון. קובץ גיבוי
// נשמר אצל המשתמש, למשל ב-Google Drive, ואסור שיכיל משהו שמאפשר להתחבר.

const { z } = require("zod");
const { fields } = require("../validation/schemas");

const FORMAT = "celery-backup";
const VERSION = 2;

// תקרות שפויות לקובץ. אפליקציה אישית לא מגיעה לזה גם אחרי עשור.
const MAX_ROWS = 20000;
const MAX_JSON_TEXT = 100000;

// ---------- סכימת הקובץ ----------
//
// קובץ גיבוי הוא קלט לא מהימן: הוא עבר דרך המחשב של המשתמש, ואפשר
// לערוך אותו ידנית. לכן כל שדה נבדק לפני שנוגעים במסד.

const ref = z.number().int().nonnegative();
const nullableRef = ref.nullable().optional().default(null);
const num = z.number().finite();
const nullableNum = num.nullable().optional().default(null);
const int = z.number().int();
const time = z.string().regex(fields.TIME_RE);
const isoDate = z.iso.datetime().optional();
const mode = z.enum(["PERCENT", "ABSOLUTE"]);

// שדות שנשמרים במסד כמחרוזת JSON (אין טיפוס Json ב-SQLite)
const jsonText = z
  .string()
  .max(MAX_JSON_TEXT)
  .refine((s) => {
    try {
      JSON.parse(s);
      return true;
    } catch {
      return false;
    }
  }, "שדה JSON לא תקין");

const jobSchema = z.object({
  ref,
  name: z.string().min(1).max(60),
  employer: z.string().max(80).nullable().optional().default(null),
  isActive: z.boolean(),
  archivedAt: z.iso.datetime().nullable().optional().default(null),
  payType: z.enum(["HOURLY", "MONTHLY"]),
  hourlyRate: num.min(0).max(10000).nullable().optional().default(null),
  monthlySalary: nullableNum,
  overtimeMode: mode,
  overtimeValue: num,
  weekendMode: mode,
  weekendValue: num,
  holidayMode: mode,
  holidayValue: num,
  overtimeThresholdHours: num.min(0).max(24),
  weekendStartDow: int.min(0).max(6),
  weekendStartHour: int.min(0).max(24),
  weekendEndDow: int.min(0).max(6),
  weekendEndHour: int.min(0).max(24),
  defaultStart: time,
  defaultEnd: time,
  annualVacationDays: nullableNum,
  sickAccrualPerMonth: num,
  sickAccrualCap: num,
  createdAt: isoDate,
});

const workdaySchema = z.object({
  jobRef: nullableRef,
  date: fields.date,
  dow: int.min(0).max(6),
  start: time,
  end: time,
  salary: int.min(0),
});

const expenseSchema = z.object({
  ref,
  date: fields.date,
  amountAgorot: int.positive(),
  description: z.string().min(1).max(200),
  category: z.string().min(1).max(40),
  merchant: z.string().max(80).nullable().optional().default(null),
  source: z.enum(["MANUAL", "STATEMENT"]),
  matchedStatementLineRef: nullableRef,
  createdAt: isoDate,
});

const taxProfileSchema = z.object({
  creditPoints: num.min(0).max(50),
  pensionPercent: num.min(0).max(100),
  entitlements: jsonText,
  manualOverride: z.boolean(),
  exemptions: jsonText,
});

const payslipSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  grossAgorot: int.nullable().optional().default(null),
  netAgorot: int.nullable().optional().default(null),
  deductions: jsonText,
  hoursReported: nullableNum,
  daysReported: int.nullable().optional().default(null),
  vacationBalance: nullableNum,
  sickBalance: nullableNum,
  sickDaysUsed: nullableNum,
  comparison: jsonText,
  alerts: jsonText,
  reportText: z.string().max(MAX_JSON_TEXT),
  createdAt: isoDate,
});

const statementLineSchema = z.object({
  ref,
  date: fields.date,
  amountAgorot: int,
  merchantRaw: z.string().max(300),
  matchStatus: z.enum(["MATCHED", "REVIEW", "ANOMALY"]),
  matchedExpenseRef: nullableRef,
  confidence: nullableNum,
  alertReason: z.string().max(500).nullable().optional().default(null),
  createdAt: isoDate,
});

// בדיקות שחוצות בין רשימות: כל ref שמצביעים עליו חייב להתקיים, ואין
// כפילויות שהמסד ידחה בגלל אילוצי unique. עדיף לדחות את הקובץ כאן עם
// הודעה ברורה מאשר לתת לטרנזקציה ליפול על אילוץ.
function crossCheck(b, ctx) {
  const fail = (message) => ctx.addIssue({ code: "custom", message });
  const refsOf = (rows) => new Set(rows.map((r) => r.ref));
  const jobRefs = refsOf(b.jobs);
  const expenseRefs = refsOf(b.expenses);
  const lineRefs = refsOf(b.statementLines);

  if (jobRefs.size !== b.jobs.length) fail("מזהה מקום עבודה כפול בקובץ");
  if (expenseRefs.size !== b.expenses.length) fail("מזהה הוצאה כפול בקובץ");
  if (lineRefs.size !== b.statementLines.length) fail("מזהה שורת עו״ש כפול בקובץ");

  const dayKeys = new Set();
  for (const d of b.workdays) {
    if (d.jobRef != null && !jobRefs.has(d.jobRef)) fail(`יום ${d.date} מצביע על מקום עבודה שלא קיים בקובץ`);
    const key = `${d.jobRef}|${d.date}`;
    if (dayKeys.has(key)) fail(`היום ${d.date} מופיע פעמיים באותו מקום עבודה`);
    dayKeys.add(key);
  }
  for (const e of b.expenses)
    if (e.matchedStatementLineRef != null && !lineRefs.has(e.matchedStatementLineRef))
      fail("הוצאה מצביעה על שורת עו״ש שלא קיימת בקובץ");
  for (const l of b.statementLines)
    if (l.matchedExpenseRef != null && !expenseRefs.has(l.matchedExpenseRef))
      fail("שורת עו״ש מצביעה על הוצאה שלא קיימת בקובץ");

  const months = new Set();
  for (const p of b.payslips) {
    if (months.has(p.month)) fail(`התלוש של ${p.month} מופיע פעמיים`);
    months.add(p.month);
  }
}

const backupSchema = z
  .object({
    format: z.literal(FORMAT, { error: "זה לא קובץ גיבוי של Celery" }),
    version: z.literal(VERSION, { error: "גרסת קובץ הגיבוי אינה נתמכת" }),
    exportedAt: z.string().optional(),
    jobs: z.array(jobSchema).max(MAX_ROWS),
    workdays: z.array(workdaySchema).max(MAX_ROWS),
    expenses: z.array(expenseSchema).max(MAX_ROWS),
    taxProfile: taxProfileSchema.nullable(),
    payslips: z.array(payslipSchema).max(MAX_ROWS),
    statementLines: z.array(statementLineSchema).max(MAX_ROWS),
  })
  .superRefine(crossCheck);

// ---------- ייצוא ----------

const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

// פונקציה טהורה: שורות מהמסד → אובייקט גיבוי. נפרדת מהשליפה כדי
// שאפשר יהיה לבדוק אותה בלי מסד.
function serialize({ jobs, workdays, expenses, taxProfile, payslips, statementLines }, now = new Date()) {
  // eslint-disable-next-line no-unused-vars
  const strip = ({ id, userId, updatedAt, ...rest }) => rest;
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: now.toISOString(),
    jobs: jobs.map((j) => ({ ...strip(j), ref: j.id, archivedAt: iso(j.archivedAt), createdAt: iso(j.createdAt) })),
    workdays: workdays.map(({ jobId, ...d }) => ({ ...strip(d), jobRef: jobId ?? null })),
    expenses: expenses.map(({ matchedStatementLineId, ...e }) => ({
      ...strip(e),
      ref: e.id,
      matchedStatementLineRef: matchedStatementLineId ?? null,
      createdAt: iso(e.createdAt),
    })),
    taxProfile: taxProfile ? strip(taxProfile) : null,
    payslips: payslips.map((p) => ({ ...strip(p), createdAt: iso(p.createdAt) })),
    statementLines: statementLines.map(({ matchedExpenseId, ...l }) => ({
      ...strip(l),
      ref: l.id,
      matchedExpenseRef: matchedExpenseId ?? null,
      createdAt: iso(l.createdAt),
    })),
  };
}

async function exportUserData(prisma, userId) {
  const where = { userId };
  const [jobs, workdays, expenses, taxProfile, payslips, statementLines] = await Promise.all([
    prisma.job.findMany({ where, orderBy: { id: "asc" } }),
    prisma.workDay.findMany({ where, orderBy: [{ date: "asc" }, { id: "asc" }] }),
    prisma.expense.findMany({ where, orderBy: { id: "asc" } }),
    prisma.taxProfile.findUnique({ where }),
    prisma.payslipAnalysis.findMany({ where, orderBy: { month: "asc" } }),
    prisma.statementLine.findMany({ where, orderBy: { id: "asc" } }),
  ]);
  return serialize({ jobs, workdays, expenses, taxProfile, payslips, statementLines });
}

// ---------- שחזור ----------

const toDate = (s) => (s ? new Date(s) : undefined);

/**
 * מחליף את כל נתוני המשתמש בתוכן הגיבוי. חייב לרוץ בתוך טרנזקציה —
 * הפונקציה מקבלת את tx ולא פותחת אחת בעצמה, כדי שאפשר יהיה לבדוק אותה
 * עם tx מזויף.
 *
 * @param tx       Prisma transaction client
 * @param userId   המשתמש המחובר. כל שורה נכתבת עם ה-userId הזה בלבד,
 *                 ולכן קובץ לא יכול לכתוב נתונים לחשבון של מישהו אחר.
 * @param backup   אובייקט שכבר עבר את backupSchema
 */
async function restoreUserData(tx, userId, backup) {
  const where = { userId };

  // מחיקה לפני כתיבה. ימי עבודה נמחקים לפני מקומות העבודה כדי לא
  // להסתמך על cascade.
  await tx.workDay.deleteMany({ where });
  await tx.statementLine.deleteMany({ where });
  await tx.expense.deleteMany({ where });
  await tx.payslipAnalysis.deleteMany({ where });
  await tx.taxProfile.deleteMany({ where });
  await tx.job.deleteMany({ where });

  // בדיוק מקום עבודה פעיל אחד: הראשון שמסומן פעיל ולא בארכיון, ואם אין
  // כזה — הראשון שלא בארכיון.
  const live = backup.jobs.filter((j) => !j.archivedAt);
  const activeRef = (live.find((j) => j.isActive) || live[0])?.ref;

  const jobIds = new Map();
  for (const { ref: r, createdAt, archivedAt, ...j } of backup.jobs) {
    const row = await tx.job.create({
      data: {
        ...j,
        userId,
        isActive: r === activeRef,
        archivedAt: archivedAt ? new Date(archivedAt) : null,
        createdAt: toDate(createdAt),
      },
    });
    jobIds.set(r, row.id);
  }

  if (backup.workdays.length) {
    await tx.workDay.createMany({
      data: backup.workdays.map(({ jobRef, ...d }) => ({
        ...d,
        userId,
        jobId: jobRef == null ? null : jobIds.get(jobRef),
      })),
    });
  }

  // הוצאות ושורות עו״ש מצביעות זו על זו. יוצרים את שתיהן קודם בלי
  // ההצבעות, ואז משלימים אותן כשה-id החדשים ידועים.
  const expenseIds = new Map();
  for (const { ref: r, matchedStatementLineRef, createdAt, ...e } of backup.expenses) {
    const row = await tx.expense.create({ data: { ...e, userId, createdAt: toDate(createdAt) } });
    expenseIds.set(r, row.id);
  }
  const lineIds = new Map();
  for (const { ref: r, matchedExpenseRef, createdAt, ...l } of backup.statementLines) {
    const row = await tx.statementLine.create({ data: { ...l, userId, createdAt: toDate(createdAt) } });
    lineIds.set(r, row.id);
  }
  for (const e of backup.expenses) {
    if (e.matchedStatementLineRef == null) continue;
    await tx.expense.update({
      where: { id: expenseIds.get(e.ref) },
      data: { matchedStatementLineId: lineIds.get(e.matchedStatementLineRef) },
    });
  }
  for (const l of backup.statementLines) {
    if (l.matchedExpenseRef == null) continue;
    await tx.statementLine.update({
      where: { id: lineIds.get(l.ref) },
      data: { matchedExpenseId: expenseIds.get(l.matchedExpenseRef) },
    });
  }

  if (backup.taxProfile) await tx.taxProfile.create({ data: { ...backup.taxProfile, userId } });

  if (backup.payslips.length) {
    await tx.payslipAnalysis.createMany({
      data: backup.payslips.map(({ createdAt, ...p }) => ({ ...p, userId, createdAt: toDate(createdAt) })),
    });
  }

  return {
    jobs: backup.jobs.length,
    workdays: backup.workdays.length,
    expenses: backup.expenses.length,
    payslips: backup.payslips.length,
    statementLines: backup.statementLines.length,
    taxProfile: Boolean(backup.taxProfile),
  };
}

module.exports = { FORMAT, VERSION, backupSchema, serialize, exportUserData, restoreUserData };
