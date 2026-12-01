// יתרות ימי חופשה ומחלה.
//
// היררכיית מקורות, מהאמין לפחות אמין:
//   1. **התלוש** — הרישום של המעסיק עצמו. זה המקור הקובע.
//   2. **הגדרה ידנית** — מה שכתוב בחוזה של המשתמש.
//   3. **המינימום החוקי** — רק כרפרנס, ורק למחלה.
//
// למה אין ברירת מחדל לחופשה: הזכאות תלויה בוותק ובהסכם העבודה, ורוב
// ההסכמים נדיבים מהמינימום החוקי. מספר מנוחש כאן היה גרוע יותר מכלום —
// המשתמש היה מתכנן חופשה על סמך יתרה שגויה.

// חוק דמי מחלה, תשל״ו-1976: צבירה של יום וחצי לכל חודש עבודה מלא,
// עד תקרה של 90 ימים.
const STATUTORY_SICK = {
  perMonth: 1.5,
  cap: 90,
  source: "חוק דמי מחלה, תשל״ו-1976",
  url: "https://www.nevo.co.il/law_html/law00/71572.htm",
};

const round1 = (n) => Math.round(n * 10) / 10;
const sumUsed = (slips) => round1(slips.reduce((s, p) => s + (Number(p.sickDaysUsed) || 0), 0));

/**
 * מרכיב תמונת יתרות מהתלושים שנשמרו ומהפרופיל.
 *
 * ימי מחלה שנוצלו (sickDaysUsed, מחולץ מהתלוש) מקטינים את היתרה — אבל
 * רק פעם אחת. יתרה שכתובה בתלוש כבר כוללת את הניצול של אותו חודש,
 * ולכן היא העוגן, ומורידים ממנה רק ניצול מתלושים **מאוחרים** ממנה.
 * בלי שום יתרה בתלוש — מורידים את כל הניצול מאומדן הצבירה.
 *
 * @param {Array} payslips רשומות PayslipAnalysis של המשתמש (בכל סדר)
 * @param {object} wageProfile
 * @param {number} monthsWorked מספר חודשים שיש בהם ימי עבודה ביומן
 */
function buildBalances(payslips = [], wageProfile = {}, monthsWorked = 0) {
  const perMonth = Number(wageProfile.sickAccrualPerMonth ?? STATUTORY_SICK.perMonth);
  const cap = Number(wageProfile.sickAccrualCap ?? STATUTORY_SICK.cap);
  const annualVacation = wageProfile.annualVacationDays ?? null;

  const sorted = [...(payslips || [])].sort((a, b) => a.month.localeCompare(b.month));
  const lastWith = (field) => [...sorted].reverse().find((p) => p[field] != null) || null;
  const vacationSlip = lastWith("vacationBalance");
  const sickSlip = lastWith("sickBalance");

  const fromPayslip = {
    vacation: vacationSlip?.vacationBalance ?? null,
    vacationMonth: vacationSlip?.month ?? null,
    sick: sickSlip?.sickBalance ?? null,
    month: sickSlip?.month ?? null,
  };

  // ניצול שעוד לא משתקף ביתרה: אחרי העוגן, או הכל כשאין עוגן
  const usedSlips = sickSlip ? sorted.filter((p) => p.month > sickSlip.month) : sorted;
  const usedDays = sumUsed(usedSlips);
  const usedNote = usedDays > 0
    ? ` בניכוי ${usedDays} ימי מחלה שנוצלו לפי התלושים (${usedSlips.filter((p) => Number(p.sickDaysUsed) > 0).map((p) => p.month).join(", ")}).`
    : "";

  // אומדן מחלה לפי צבירה — רק כשאין נתון בתלוש
  const estimatedSick = Math.max(0, round1(Math.min(cap, round1(monthsWorked * perMonth)) - usedDays));
  const hasEstimate = monthsWorked > 0 || usedDays > 0;

  const vacation = {
    balance: fromPayslip.vacation,
    source: fromPayslip.vacation != null ? "payslip" : "unknown",
    annualEntitlement: annualVacation,
    note:
      fromPayslip.vacation != null
        ? `לפי התלוש של ${fromPayslip.vacationMonth}.`
        : annualVacation != null
        ? "לא נמצאה יתרה בתלוש. הזכאות השנתית שהגדרת מוצגת כרפרנס בלבד."
        : "אין נתון. העלה תלוש שמופיעה בו יתרת חופשה, או הגדר זכאות שנתית בהגדרות.",
  };

  const sick = {
    balance: fromPayslip.sick != null ? Math.max(0, round1(fromPayslip.sick - usedDays)) : estimatedSick,
    source: fromPayslip.sick != null ? "payslip" : hasEstimate ? "estimate" : "unknown",
    accrualPerMonth: perMonth,
    cap,
    usedDays,
    note:
      fromPayslip.sick != null
        ? `לפי התלוש של ${fromPayslip.month}.${usedNote}`
        : hasEstimate
        ? `אומדן לפי ${perMonth} ימים לחודש על ${monthsWorked} חודשי עבודה ביומן.${usedNote} היתרה בפועל עשויה להיות שונה — התלוש קובע.`
        : "אין מספיק נתונים לאומדן.",
    statutory: STATUTORY_SICK,
  };

  return { vacation, sick };
}

module.exports = { buildBalances, STATUTORY_SICK };
