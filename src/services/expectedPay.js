// שכר צפוי לחודש: ברוטו מהיומן, התאמה לימי מחלה, ניכויים לפי מנוע המס → נטו צפוי.
//
// פונקציה טהורה, בלי מסד ובלי AI (spec.md 7.3: ה-AI מחלץ, הקוד משווה).
// התוצאה היא מה ש*היה אמור* להופיע בתלוש לפי מה שרשמת, וההשוואה מול
// מה שהמודל חילץ נעשית ב-payslipCompare.js.
//
// שלוש הנחות שחשוב שיהיו גלויות — כל אחת מוחזרת ב-limitations:
// 1. **ימי מחלה כרצף אחד.** החוק משלם לפי רצף היעדרות: יום ראשון 0%,
//    שני ושלישי 50%, מהרביעי 100%. התלוש מדווח רק כמה ימים, לא כמה רצפים,
//    ולכן מניחים רצף אחד. כמה רצפים קצרים = פחות תשלום מהתחזית.
// 2. **שווי יום מחלה = ממוצע יום עבודה ביומן באותו חודש.**
// 3. **ניכויים שלא מודלים** (ועד, ארוחות, הלוואות — "אחר" בתלוש) לא נכנסים
//    לתחזית. לכן ההשוואה לנטו נעשית גם מול "נטו + אחר".

const { computeDeductions, availableYears } = require("./tax/engine");

// חוק דמי מחלה, תשל״ו-1976, סעיף 2(א): היום הראשון ללא תשלום, השני והשלישי
// ב-50%, ומהרביעי ב-100% — לכל רצף היעדרות.
const SICK_PAY_SCHEDULE = { firstDay: 0, secondAndThird: 0.5, fromFourth: 1 };

/** כמה "ימי שכר מלאים" שווה רצף מחלה של n ימים. */
function paidSickDayEquivalent(n) {
  const days = Math.max(0, Math.floor(Number(n) || 0));
  if (!days) return 0;
  const second3 = Math.min(Math.max(days - 1, 0), 2);
  const rest = Math.max(days - 3, 0);
  return SICK_PAY_SCHEDULE.firstDay + second3 * SICK_PAY_SCHEDULE.secondAndThird + rest * SICK_PAY_SCHEDULE.fromFourth;
}

/**
 * @param {object} p
 * @param {Array}  p.workdays    ימי העבודה של החודש (salary בשקלים, ברוטו)
 * @param {object} [p.job]       מקום העבודה (payType, monthlySalary)
 * @param {number} [p.sickDaysUsed] ימי מחלה שחולצו מהתלוש
 * @param {object} [p.taxProfile] { creditPoints, pensionPercent }
 * @param {string} p.month       'YYYY-MM'
 */
function expectedPay({ workdays = [], job = null, sickDaysUsed = null, taxProfile = null, month }) {
  const limitations = [];
  const journalGrossAgorot = workdays.reduce((s, d) => s + Math.round(Number(d.salary) * 100), 0);
  const avgDailyAgorot = workdays.length ? Math.round(journalGrossAgorot / workdays.length) : null;
  const monthly = job?.payType === "MONTHLY" && Number(job.monthlySalary) > 0;

  // בסיס הברוטו: בשכר חודשי — השכר החודשי (spec.md 5.4); בשעתי — סכום היומן
  let baseGrossAgorot = monthly ? Math.round(Number(job.monthlySalary) * 100) : journalGrossAgorot;

  // ── ימי מחלה ──
  const sickDays = Number(sickDaysUsed) > 0 ? Number(sickDaysUsed) : 0;
  let sick = null;
  if (sickDays) {
    const paidEquivalent = paidSickDayEquivalent(sickDays);
    if (avgDailyAgorot == null) {
      limitations.push(`יש ${sickDays} ימי מחלה בתלוש, אבל אין ימי עבודה ביומן לחודש הזה ולכן אי אפשר להעריך את שווי יום המחלה.`);
    } else if (monthly) {
      // עובד חודשי: השכר החודשי כבר כולל את ימי המחלה; מורידים את החלק שלא משולם
      const unpaidAgorot = Math.round(avgDailyAgorot * (sickDays - paidEquivalent));
      sick = { days: sickDays, paidEquivalent, dailyAgorot: avgDailyAgorot, adjustmentAgorot: -unpaidAgorot };
    } else {
      // עובד שעתי: ימי המחלה לא ביומן; מוסיפים את דמי המחלה המשולמים
      const paidAgorot = Math.round(avgDailyAgorot * paidEquivalent);
      sick = { days: sickDays, paidEquivalent, dailyAgorot: avgDailyAgorot, adjustmentAgorot: paidAgorot };
    }
    if (sick) {
      limitations.push(
        `דמי מחלה חושבו לפי רצף אחד של ${sickDays} ימים (יום ראשון 0%, שני–שלישי 50%, מהרביעי 100%) ` +
        `ולפי ממוצע יום עבודה ביומן. כמה רצפים קצרים משולמים פחות.`
      );
    }
  }
  const expectedGrossAgorot = Math.max(0, baseGrossAgorot + (sick?.adjustmentAgorot || 0));

  // ── ניכויים ונטו ──
  const year = Number(String(month || "").slice(0, 4));
  let tax = null;
  if (!availableYears().includes(year)) {
    limitations.push(`אין נתוני מס לשנת ${year || "?"}, ולכן הנטו הצפוי לא חושב.`);
  } else if (expectedGrossAgorot > 0) {
    tax = computeDeductions(expectedGrossAgorot / 100, taxProfile || {}, year);
    limitations.push(...tax.limitations);
  }

  return {
    journalGrossAgorot,
    baseGrossSource: monthly ? "monthlySalary" : "journal",
    sick,
    expectedGrossAgorot,
    deductions: tax?.deductions ?? null,          // באגורות: incomeTax, nationalInsurance, healthInsurance, pension
    totalDeductionsAgorot: tax?.totalDeductionsAgorot ?? null,
    expectedNetAgorot: tax?.netAgorot ?? null,
    limitations,
  };
}

module.exports = { expectedPay, paidSickDayEquivalent, SICK_PAY_SCHEDULE };
