// נטו צפוי: ברוטו מהיומן → התאמה לימי מחלה → ניכויים לפי מנוע המס → השוואה לתלוש.
const { test } = require("node:test");
const assert = require("node:assert");
const { expectedPay, paidSickDayEquivalent } = require("../src/services/expectedPay");
const { compareToJournal } = require("../src/services/payslipCompare");
const { computeDeductions } = require("../src/services/tax/engine");

const MONTH = "2026-08";
const days = (n, salary = 400) =>
  Array.from({ length: n }, (_, i) => ({ date: `2026-08-${String(i + 3).padStart(2, "0")}`, start: "09:00", end: "17:00", salary }));
const HOURLY = { payType: "HOURLY", hourlyRate: 50 };
const PROFILE = { creditPoints: 2.25, pensionPercent: 0 };

test("דמי מחלה לפי החוק: יום ראשון 0, שני-שלישי 50%, מהרביעי 100%", () => {
  assert.equal(paidSickDayEquivalent(0), 0);
  assert.equal(paidSickDayEquivalent(1), 0);
  assert.equal(paidSickDayEquivalent(2), 0.5);
  assert.equal(paidSickDayEquivalent(3), 1);
  assert.equal(paidSickDayEquivalent(4), 2);
  assert.equal(paidSickDayEquivalent(6), 4);
});

test("בלי ימי מחלה: ברוטו צפוי = היומן, ונטו = מנוע המס על אותו ברוטו", () => {
  const e = expectedPay({ workdays: days(10), job: HOURLY, taxProfile: PROFILE, month: MONTH });
  assert.equal(e.expectedGrossAgorot, 400000);
  assert.equal(e.sick, null);
  assert.equal(e.expectedNetAgorot, computeDeductions(4000, PROFILE, 2026).netAgorot);
  assert.ok(e.expectedNetAgorot < e.expectedGrossAgorot);
});

test("שעתי: ימי מחלה מוסיפים דמי מחלה לפי ממוצע יום ביומן", () => {
  // 4 ימי מחלה = 2 ימי שכר מלאים × 400
  const e = expectedPay({ workdays: days(10), job: HOURLY, sickDaysUsed: 4, taxProfile: PROFILE, month: MONTH });
  assert.equal(e.sick.adjustmentAgorot, 80000);
  assert.equal(e.expectedGrossAgorot, 480000);
  assert.match(e.limitations.join(" "), /רצף אחד/);
});

test("חודשי: הבסיס הוא השכר החודשי, וימי מחלה מורידים את החלק שלא משולם", () => {
  const job = { payType: "MONTHLY", monthlySalary: 9100 };
  // 4 ימים, 2 משולמים → 2 ימים × 400 לא משולמים
  const e = expectedPay({ workdays: days(10), job, sickDaysUsed: 4, taxProfile: PROFILE, month: MONTH });
  assert.equal(e.baseGrossSource, "monthlySalary");
  assert.equal(e.sick.adjustmentAgorot, -80000);
  assert.equal(e.expectedGrossAgorot, 910000 - 80000);
});

test("שנה בלי נתוני מס: אין נטו צפוי, ויש הסבר", () => {
  const e = expectedPay({ workdays: days(5), job: HOURLY, month: "2019-03" });
  assert.equal(e.expectedNetAgorot, null);
  assert.match(e.limitations.join(" "), /אין נתוני מס לשנת 2019/);
});

// תלוש "מושלם" לפי המנוע, כדי לבדוק שאין התראות שווא
function perfectPayslip(grossShekels, profile = PROFILE) {
  const t = computeDeductions(grossShekels, profile, 2026);
  return {
    grossShekels,
    netShekels: t.netAgorot / 100,
    deductions: {
      incomeTax: t.deductions.incomeTaxAgorot / 100,
      nationalInsurance: t.deductions.nationalInsuranceAgorot / 100,
      healthTax: t.deductions.healthInsuranceAgorot / 100,
      pension: t.deductions.pensionAgorot / 100,
      other: null,
    },
    unreadableFields: [],
  };
}

test("תלוש שתואם את המנוע — בלי התראות נטו או ניכויים", () => {
  const c = compareToJournal(perfectPayslip(4000), days(10), { month: MONTH, job: HOURLY, taxProfile: PROFILE });
  assert.deepEqual(c.alerts, []);
  assert.equal(c.net.lines.every((l) => !l.flagged), true);
});

test("מס הכנסה גבוה מהצפוי — מסומן לבדיקה, וגם הנטו", () => {
  const slip = perfectPayslip(4000);
  slip.deductions.incomeTax += 300;
  slip.netShekels -= 300;
  const c = compareToJournal(slip, days(10), { month: MONTH, job: HOURLY, taxProfile: PROFILE });
  const fields = c.alerts.map((a) => a.field);
  assert.ok(fields.includes("מס הכנסה"));
  assert.ok(fields.includes("נטו"));
  assert.ok(c.alerts.every((a) => a.level === "לבדיקה"));
});

test("ניכויים 'אחר' (ועד, ארוחות) לא נחשבים פער בנטו", () => {
  const slip = perfectPayslip(4000);
  slip.deductions.other = 250;
  slip.netShekels -= 250;
  const c = compareToJournal(slip, days(10), { month: MONTH, job: HOURLY, taxProfile: PROFILE });
  assert.equal(c.alerts.some((a) => a.field === "נטו"), false);
});

test("בלי הקשר (month) — ההשוואה הישנה, בלי נטו", () => {
  const c = compareToJournal(perfectPayslip(4000), days(10));
  assert.equal(c.net, null);
  assert.equal(c.expected, null);
});
