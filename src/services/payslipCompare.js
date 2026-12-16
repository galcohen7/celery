// הצלבת תלוש מול יומן ימי העבודה — קוד דטרמיניסטי, לא AI (spec.md 7.3).
//
// ה-AI מחזיר מה כתוב בתלוש. כאן אנחנו מחשבים מה *היה אמור* להיות כתוב
// לפי היומן, ומשווים. כך התוצאה ניתנת לשחזור ולא משתנה בין הרצות.
//
// מה מושווה:
//   ברוטו   — מול ברוטו צפוי (יומן / שכר חודשי, מותאם לימי מחלה)
//   ניכויים — כל שורה מול מנוע המס (מס הכנסה, ביטוח לאומי, מס בריאות, פנסיה)
//   נטו     — מול נטו צפוי = ברוטו צפוי פחות הניכויים שלנו
// החישוב הצפוי עצמו ב-expectedPay.js.
//
// פערי נטו וניכויים מסומנים "לבדיקה" ולא "חריג": המנוע לא מדגם הכל (הטבת
// פנסיה 45א, ניכויי "אחר"), ופער יכול להיות הסבר לגיטימי ולא טעות של המעסיק.

const { shiftHours } = require("./salary");
const { expectedPay } = require("./expectedPay");
const { computeDeductions, availableYears } = require("./tax/engine");

// סטייה מותרת בשורת ניכוי: 5% או 5 ₪, הגדול מביניהם — הפרשי עיגול
// ונקודות זיכוי חלקיות לא אמורים להפוך להתראה.
const DEDUCTION_TOLERANCE_PCT = 5;
const DEDUCTION_TOLERANCE_AGOROT = 500;

// מיפוי: שם השדה שה-AI מחלץ (שקלים) ← שם השדה במנוע המס (אגורות)
const DEDUCTION_FIELDS = [
  { key: "incomeTax", engine: "incomeTaxAgorot", label: "מס הכנסה" },
  { key: "nationalInsurance", engine: "nationalInsuranceAgorot", label: "ביטוח לאומי" },
  { key: "healthTax", engine: "healthInsuranceAgorot", label: "מס בריאות" },
  { key: "pension", engine: "pensionAgorot", label: "פנסיה" },
];

// סף הסטייה שמעליו מתריעים. אחוז ולא סכום קבוע, כדי שיתאים גם לחודש
// חלקי וגם למשרה מלאה. 2% מכסה הפרשי עיגול לגיטימיים.
const TOLERANCE_PCT = 2;

const shekelsToAgorot = (s) => (s == null ? null : Math.round(Number(s) * 100));

function summarizeJournal(workdays) {
  let totalAgorot = 0, totalHours = 0;
  for (const d of workdays) {
    totalAgorot += Number(d.salary) * 100; // שכר יומי נשמר בשקלים שלמים
    totalHours += shiftHours(d.start, d.end);
  }
  return { days: workdays.length, hours: Math.round(totalHours * 100) / 100, grossAgorot: totalAgorot };
}

function pctDiff(actual, expected) {
  if (!expected) return null;
  return ((actual - expected) / expected) * 100;
}

/**
 * @param {object} extracted תוצאת ה-AI (סכומים בשקלים)
 * @param {Array} workdays ימי העבודה של אותו חודש
 * @param {object} [ctx] { month, job, taxProfile } — בלי month אין חישוב נטו
 */
function compareToJournal(extracted, workdays, ctx = {}) {
  const journal = summarizeJournal(workdays);
  const reportedGross = shekelsToAgorot(extracted.grossShekels);
  const alerts = [];

  const expected = ctx.month
    ? expectedPay({
        workdays, job: ctx.job, taxProfile: ctx.taxProfile, month: ctx.month,
        sickDaysUsed: extracted.sickDaysUsed,
      })
    : null;
  const expectedGross = expected ? expected.expectedGrossAgorot : journal.grossAgorot;

  // ברוטו
  let grossDiffPct = null;
  if (reportedGross != null && expectedGross > 0) {
    grossDiffPct = pctDiff(reportedGross, expectedGross);
    if (Math.abs(grossDiffPct) > TOLERANCE_PCT) {
      const basis = expected?.baseGrossSource === "monthlySalary" ? "לפי השכר החודשי" : "לפי היומן";
      const sickNote = expected?.sick ? " (כולל התאמה לימי מחלה)" : "";
      alerts.push({
        level: grossDiffPct < 0 ? "חריג" : "לבדיקה",
        field: "ברוטו",
        message: `הברוטו בתלוש ${fmt(reportedGross)} ₪, ו${basis} ציפינו ל-${fmt(expectedGross)} ₪${sickNote} ` +
          `(${grossDiffPct > 0 ? "+" : ""}${grossDiffPct.toFixed(1)}%).`,
      });
    }
  }

  const net = expected ? compareNet(extracted, expected, reportedGross, ctx.month, ctx.taxProfile, alerts) : null;

  // ימים
  if (extracted.daysReported != null && journal.days > 0 && extracted.daysReported !== journal.days) {
    alerts.push({
      level: "לבדיקה",
      field: "ימים",
      message: `בתלוש ${extracted.daysReported} ימים, ביומן ${journal.days}.`,
    });
  }

  // שעות
  if (extracted.hoursReported != null && journal.hours > 0) {
    const d = Math.abs(extracted.hoursReported - journal.hours);
    if (d > 1) {
      alerts.push({
        level: "לבדיקה",
        field: "שעות",
        message: `בתלוש ${extracted.hoursReported} שעות, ביומן ${journal.hours}.`,
      });
    }
  }

  // שדות שה-AI לא הצליח לקרוא — לא ממצא פיננסי, אבל המשתמש חייב לדעת
  // שההשוואה חלקית ולא להסיק ממנה יותר ממה שיש.
  if (Array.isArray(extracted.unreadableFields) && extracted.unreadableFields.length) {
    alerts.push({
      level: "לבדיקה",
      field: "קריאות",
      message: `שדות שלא נקראו בוודאות מהמסמך: ${extracted.unreadableFields.join(", ")}. כדאי לבדוק ידנית.`,
    });
  }

  if (!workdays.length) {
    alerts.push({
      level: "לבדיקה",
      field: "יומן",
      message: "לא נמצאו ימי עבודה ביומן לחודש הזה, ולכן לא ניתן להצליב את הברוטו.",
    });
  }

  return {
    journal,
    expected,
    net,
    reported: {
      grossAgorot: reportedGross,
      netAgorot: shekelsToAgorot(extracted.netShekels),
      days: extracted.daysReported,
      hours: extracted.hoursReported,
    },
    grossDiffPct,
    alerts,
  };
}

// ניכויים ונטו מול מנוע המס.
//
// שורות הניכוי מחושבות על הברוטו **המדווח** כשיש כזה: אם הברוטו עצמו שונה
// זה כבר דווח למעלה, וכך שורת ניכוי לא "נכשלת" רק בגלל ברוטו שונה. הנטו,
// לעומת זאת, משווה את מה שהיה אמור להגיע לחשבון לפי היומן מול מה שהגיע.
function compareNet(extracted, expected, reportedGross, month, taxProfile, alerts) {
  const year = Number(String(month).slice(0, 4));
  if (!availableYears().includes(year)) return null;

  const basisGross = reportedGross ?? expected.expectedGrossAgorot;
  if (!basisGross) return null;
  const onBasis = computeDeductions(basisGross / 100, taxProfile || {}, year);
  const reportedDed = extracted.deductions || {};

  const lines = DEDUCTION_FIELDS.map((f) => {
    const exp = onBasis.deductions[f.engine];
    const rep = shekelsToAgorot(reportedDed[f.key]);
    const diff = rep == null ? null : rep - exp;
    const tol = Math.max(DEDUCTION_TOLERANCE_AGOROT, (Math.abs(exp) * DEDUCTION_TOLERANCE_PCT) / 100);
    const flagged = diff != null && Math.abs(diff) > tol;
    if (flagged) {
      alerts.push({
        level: "לבדיקה",
        field: f.label,
        message: `בתלוש ${fmt(rep)} ₪, ולפי מנוע המס על ברוטו של ${fmt(basisGross)} ₪ ציפינו ל-${fmt(exp)} ₪ ` +
          `(${diff > 0 ? "+" : ""}${fmt(diff)} ₪).`,
      });
    }
    return { key: f.key, label: f.label, expectedAgorot: exp, reportedAgorot: rep, diffAgorot: diff, flagged };
  });

  // "אחר" (ועד, ארוחות, הלוואות) לא מודל, ולכן משווים את הנטו הצפוי מול נטו+אחר
  const reportedNet = shekelsToAgorot(extracted.netShekels);
  const otherAgorot = shekelsToAgorot(reportedDed.other) || 0;
  const expectedNet = expected.expectedNetAgorot;
  let netDiffPct = null;
  if (reportedNet != null && expectedNet > 0) {
    const comparable = reportedNet + otherAgorot;
    netDiffPct = pctDiff(comparable, expectedNet);
    if (Math.abs(netDiffPct) > TOLERANCE_PCT) {
      const otherNote = otherAgorot ? ` (נטו ${fmt(reportedNet)} ₪ + ניכויים אחרים ${fmt(otherAgorot)} ₪)` : "";
      alerts.push({
        level: "לבדיקה",
        field: "נטו",
        message: `לפי היומן ומנוע המס ציפינו לנטו של ${fmt(expectedNet)} ₪, ובתלוש ${fmt(comparable)} ₪${otherNote} ` +
          `(${netDiffPct > 0 ? "+" : ""}${netDiffPct.toFixed(1)}%).`,
      });
    }
  }

  return {
    basisGrossAgorot: basisGross,
    lines,
    expectedNetAgorot: expectedNet,
    reportedNetAgorot: reportedNet,
    otherDeductionsAgorot: otherAgorot,
    netDiffPct,
    limitations: expected.limitations,
  };
}

const fmt = (agorot) => (agorot / 100).toLocaleString("he-IL", { maximumFractionDigits: 2 });

module.exports = { compareToJournal, summarizeJournal, TOLERANCE_PCT };
