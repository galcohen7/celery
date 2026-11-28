// בדיקות הגיבוי המלא: ייצוא, בדיקת הקובץ ושחזור.
//
// השחזור רץ מול tx מזויף שרושם כל קריאה, כך שאפשר לבדוק את המרת
// המזהים ואת סדר הפעולות בלי מסד אמיתי.
const { test } = require("node:test");
const assert = require("node:assert");
const { serialize, backupSchema, restoreUserData, FORMAT, VERSION } = require("../src/services/backup");

const JOB = {
  id: 7, userId: 1, name: "מסעדה", employer: null, isActive: true, archivedAt: null,
  payType: "HOURLY", hourlyRate: 40, monthlySalary: null,
  overtimeMode: "PERCENT", overtimeValue: 125, weekendMode: "PERCENT", weekendValue: 150,
  holidayMode: "PERCENT", holidayValue: 150, overtimeThresholdHours: 8,
  weekendStartDow: 5, weekendStartHour: 16, weekendEndDow: 0, weekendEndHour: 8,
  defaultStart: "15:00", defaultEnd: "23:00", annualVacationDays: null,
  sickAccrualPerMonth: 1.5, sickAccrualCap: 90,
  createdAt: new Date("2026-01-01T00:00:00Z"), updatedAt: new Date("2026-02-01T00:00:00Z"),
};
const ARCHIVED = { ...JOB, id: 9, name: "ישן", isActive: false, archivedAt: new Date("2026-03-01T00:00:00Z") };

function sampleRows() {
  return {
    jobs: [JOB, ARCHIVED],
    workdays: [
      { id: 100, userId: 1, jobId: 7, date: "2026-08-07", dow: 5, start: "15:00", end: "23:00", salary: 460 },
      { id: 101, userId: 1, jobId: 9, date: "2026-08-07", dow: 5, start: "09:00", end: "12:00", salary: 120 },
    ],
    expenses: [
      { id: 50, userId: 1, date: "2026-08-02", amountAgorot: 4290, description: "סופר", category: "מזון",
        merchant: null, source: "MANUAL", matchedStatementLineId: 80, createdAt: new Date("2026-08-02T10:00:00Z") },
    ],
    taxProfile: { id: 3, userId: 1, creditPoints: 2.25, pensionPercent: 6, entitlements: "[]",
      manualOverride: false, exemptions: "[]", updatedAt: new Date() },
    payslips: [
      { id: 4, userId: 1, month: "2026-07", grossAgorot: 500000, netAgorot: 450000, deductions: "{}",
        hoursReported: 100, daysReported: 12, vacationBalance: null, sickBalance: null,
        comparison: "{}", alerts: "[]", reportText: "", createdAt: new Date("2026-08-01T00:00:00Z") },
    ],
    statementLines: [
      { id: 80, userId: 1, date: "2026-08-03", amountAgorot: 4290, merchantRaw: "SHUFERSAL", matchStatus: "MATCHED",
        matchedExpenseId: 50, confidence: 1, alertReason: null, createdAt: new Date("2026-08-04T00:00:00Z") },
    ],
  };
}

// tx מזויף: כל create מחזיר id חדש ורץ, וכל קריאה נרשמת לפי הסדר
function fakeTx() {
  const calls = [];
  let nextId = 1000;
  const model = (name) =>
    new Proxy({}, {
      get: (_, op) => async (args) => {
        calls.push({ model: name, op, args });
        if (op === "create") return { id: nextId++, ...args.data };
        return { count: 0 };
      },
    });
  const tx = new Proxy({}, { get: (_, name) => model(name) });
  return { tx, calls };
}

test("הייצוא לא כולל מזהי מסד, userId או פרטי חשבון", () => {
  const b = serialize(sampleRows());
  const text = JSON.stringify(b);
  assert.equal(b.format, FORMAT);
  assert.equal(b.version, VERSION);
  assert.ok(!text.includes('"userId"'), "userId לא אמור להופיע בקובץ");
  assert.ok(!text.includes('"id"'), "מזהי מסד מוחלפים ב-ref");
  assert.ok(!/password/i.test(text));
});

test("הייצוא שומר את הקשר בין יום עבודה למקום העבודה שלו", () => {
  const b = serialize(sampleRows());
  assert.deepEqual(b.workdays.map((d) => d.jobRef), [7, 9]);
  assert.deepEqual(b.jobs.map((j) => j.ref), [7, 9]);
});

test("קובץ שיוצא עובר את בדיקת הסכימה כפי שהוא", () => {
  const b = JSON.parse(JSON.stringify(serialize(sampleRows())));
  const r = backupSchema.safeParse(b);
  assert.ok(r.success, r.success ? "" : JSON.stringify(r.error.issues[0]));
});

test("קובץ שאינו גיבוי של Celery נדחה", () => {
  assert.equal(backupSchema.safeParse({ hello: "world" }).success, false);
  assert.equal(backupSchema.safeParse([{ date: "2026-01-01" }]).success, false);
  const b = JSON.parse(JSON.stringify(serialize(sampleRows())));
  assert.equal(backupSchema.safeParse({ ...b, version: 99 }).success, false);
});

test("יום שמצביע על מקום עבודה שלא קיים בקובץ נדחה", () => {
  const b = JSON.parse(JSON.stringify(serialize(sampleRows())));
  b.workdays[0].jobRef = 12345;
  const r = backupSchema.safeParse(b);
  assert.equal(r.success, false);
  assert.match(r.error.issues[0].message, /מקום עבודה שלא קיים/);
});

test("אותו יום פעמיים באותו מקום עבודה נדחה לפני שמגיע למסד", () => {
  const b = JSON.parse(JSON.stringify(serialize(sampleRows())));
  b.workdays.push({ ...b.workdays[0] });
  assert.equal(backupSchema.safeParse(b).success, false);
});

test("שדה JSON שבור בתלוש נדחה", () => {
  const b = JSON.parse(JSON.stringify(serialize(sampleRows())));
  b.payslips[0].alerts = "{not json";
  assert.equal(backupSchema.safeParse(b).success, false);
});

test("השחזור ממיר ref למזהים החדשים ושומר כל יום במקום העבודה הנכון", async () => {
  const backup = backupSchema.parse(JSON.parse(JSON.stringify(serialize(sampleRows()))));
  const { tx, calls } = fakeTx();
  await restoreUserData(tx, 42, backup);

  const jobCreates = calls.filter((c) => c.model === "job" && c.op === "create");
  const [activeId, archivedId] = [1000, 1001]; // הסדר בקובץ
  assert.equal(jobCreates.length, 2);

  const days = calls.find((c) => c.model === "workDay" && c.op === "createMany").args.data;
  assert.deepEqual(days.map((d) => d.jobId), [activeId, archivedId],
    "יום של מקום העבודה הישן חייב לחזור אליו, לא למקום הפעיל");
});

test("השחזור משלים את ההצבעות ההדדיות בין הוצאה לשורת עו״ש", async () => {
  const backup = backupSchema.parse(JSON.parse(JSON.stringify(serialize(sampleRows()))));
  const { tx, calls } = fakeTx();
  await restoreUserData(tx, 42, backup);

  // ה-tx המזויף מחלק מזהים לפי סדר היצירה: שני מקומות עבודה, הוצאה, שורת עו״ש
  const expenseId = 1002;
  const lineId = 1003;
  const expUpdate = calls.find((c) => c.model === "expense" && c.op === "update");
  const lineUpdate = calls.find((c) => c.model === "statementLine" && c.op === "update");
  assert.deepEqual(expUpdate.args, { where: { id: expenseId }, data: { matchedStatementLineId: lineId } });
  assert.deepEqual(lineUpdate.args, { where: { id: lineId }, data: { matchedExpenseId: expenseId } });
});

test("כל שורה נכתבת עם המשתמש המחובר בלבד", async () => {
  const backup = backupSchema.parse(JSON.parse(JSON.stringify(serialize(sampleRows()))));
  const { tx, calls } = fakeTx();
  await restoreUserData(tx, 42, backup);

  for (const c of calls) {
    if (c.op === "deleteMany") assert.deepEqual(c.args.where, { userId: 42 });
    if (c.op === "create") assert.equal(c.args.data.userId, 42, c.model);
    if (c.op === "createMany") for (const row of c.args.data) assert.equal(row.userId, 42, c.model);
  }
});

test("המחיקה קורית לפני כל כתיבה", async () => {
  const backup = backupSchema.parse(JSON.parse(JSON.stringify(serialize(sampleRows()))));
  const { tx, calls } = fakeTx();
  await restoreUserData(tx, 42, backup);
  const lastDelete = calls.map((c) => c.op).lastIndexOf("deleteMany");
  const firstWrite = calls.findIndex((c) => c.op !== "deleteMany");
  assert.ok(lastDelete < firstWrite);
});

test("אחרי שחזור יש בדיוק מקום עבודה פעיל אחד, ולא מקום שבארכיון", async () => {
  const rows = sampleRows();
  rows.jobs = [{ ...JOB, isActive: false }, { ...ARCHIVED, isActive: true }]; // קובץ שנערך ידנית
  const backup = backupSchema.parse(JSON.parse(JSON.stringify(serialize(rows))));
  const { tx, calls } = fakeTx();
  await restoreUserData(tx, 42, backup);
  const active = calls.filter((c) => c.model === "job" && c.op === "create" && c.args.data.isActive);
  assert.equal(active.length, 1);
  assert.equal(active[0].args.data.archivedAt, null);
});
