// מנוע חישוב השכר.
//
// **אין תעריף בסיס ברירת מחדל.** המשתמש חייב להזין שכר שעתי או חודשי
// כשהוא יוצר מקום עבודה, וכל יום מחושב לפיו. בעבר היה כאן 40 ₪ קבוע,
// והוא נכנס בשקט גם למי שהגדיר שכר חודשי. בלי תעריף — שגיאה מפורשת
// (MissingRateError), לא ניחוש. שאר התנאים (סופ״ש 150%, נוספות 125%,
// סף 8 שעות) נשארים ברירות מחדל, כי הם אחוז מהבסיס של המשתמש עצמו.
// ימים שכבר הוזנו לא משנים את ערכם לעולם (spec.md 5.2).
//
// **הארכת שישי (fridayPaidUntil) הוסרה.** היא הייתה כלל של מקום עבודה אחד
// שהוצג לכל משתמש כאילו הוא כללי, והיא שברה את הכלל שהמנוע משלם על הזמן
// הרשום: משמרת 15:00–19:00 הייתה מוצגת כ-4 שעות ומשולמת כ-8. במקומה
// המשמרת נרשמת בשעות שבהן היא משולמת בפועל — 15:00–23:00 — וזה נותן
// בדיוק את אותם 460 ₪ (שעה בבסיס 40 + שבע שעות סופ״ש 60). מי שצריך
// התנהגות כזו מגדיר אותה דרך חלון סוף השבוע והתעריפים, לא דרך חריג מוטבע.
//
// כל תעריף מיוצג כזוג mode+value:
//   PERCENT  → אחוז מתעריף הבסיס. 150 = פי 1.5. שינוי הבסיס מתגלגל אוטומטית.
//   ABSOLUTE → שקלים לשעה, ללא תלות בבסיס.

const HEB_DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

const DEFAULT_PROFILE = {
  payType: "HOURLY",
  hourlyRate: null,
  monthlySalary: null,
  overtimeMode: "PERCENT",
  overtimeValue: 125,
  weekendMode: "PERCENT",
  weekendValue: 150,
  holidayMode: "PERCENT",
  holidayValue: 150,
  overtimeThresholdHours: 8,
  weekendStartDow: 5,
  weekendStartHour: 16,
  weekendEndDow: 0,
  weekendEndHour: 8,
  defaultStart: "15:00",
  defaultEnd: "23:00",
};

// שעות חודשיות למשרה מלאה בישראל (42 שעות שבועיות, מאז 2018). שכר
// שעתי של עובד חודשי = שכר חודשי / 182 — כך מחושב גם ערך שעה נוספת בתלוש.
const MONTHLY_HOURS = 182;

class MissingRateError extends Error {
  constructor() {
    super("לא הוגדר שכר למקום העבודה. יש להזין שכר שעתי או חודשי בהגדרות.");
    this.name = "MissingRateError";
  }
}

// מסנן null/undefined, כדי ששדה ריק במקום העבודה לא ידרוס ברירת מחדל
function withDefaults(profile) {
  const clean = Object.fromEntries(Object.entries(profile || {}).filter(([, v]) => v != null));
  return { ...DEFAULT_PROFILE, ...clean };
}

// תעריף הבסיס לשעה: שעתי — כפי שהוזן; חודשי — השכר החודשי חלקי 182.
// מחזיר null כשאין שכר תקין, והקורא מחליט מה לעשות בזה.
function baseHourlyRate(profile) {
  const p = withDefaults(profile);
  const v = p.payType === "MONTHLY" ? Number(p.monthlySalary) / MONTHLY_HOURS : Number(p.hourlyRate);
  // Number(null) ו-Number("") הם 0, ולכן v > 0 מכסה גם שדה ריק
  return Number.isFinite(v) && v > 0 ? v : null;
}

function hasRate(profile) {
  return baseHourlyRate(profile) != null;
}

// מתרגם זוג mode+value לתעריף שקלי לשעה.
function resolveRate(mode, value, baseRate) {
  return mode === "ABSOLUTE" ? Number(value) : baseRate * (Number(value) / 100);
}

function toMin(t) {
  const [h, m] = String(t).split(":").map(Number);
  return h * 60 + m;
}

function dowOf(dateStr) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}

// שעות ברירת המחדל ליום חדש — אחידות לכל ימי השבוע. עד שההארכה הוסרה
// שישי קיבל 15:00–19:00 ונשען על שעת התשלום כדי להגיע ל-460; עכשיו השעות
// הרשומות הן השעות המשולמות, ולכן אין יותר מקרה חריג.
function defaults(profile) {
  const p = withDefaults(profile);
  return { start: p.defaultStart, end: p.defaultEnd };
}

// האם הדקה הזו נופלת בחלון סוף השבוע המוגדר בפרופיל.
// החלון חוצה ימים (שישי אחה״צ → ראשון בבוקר), ולכן ההשוואה היא על
// (יום, שעה) ולא על שעה בלבד.
function isWeekendMinute(baseDow, absMin, p) {
  const dow = (baseDow + Math.floor(absMin / 1440)) % 7;
  const hour = (absMin % 1440) / 60;

  const startDow = p.weekendStartDow, endDow = p.weekendEndDow;
  const afterStart = dow > startDow || (dow === startDow && hour >= p.weekendStartHour);
  const beforeEnd = dow < endDow || (dow === endDow && hour < p.weekendEndHour);

  // אם החלון עוטף את סוף השבוע היומני (שישי → ראשון), התנאי הוא "או"
  return startDow > endDow ? afterStart || beforeEnd : afterStart && beforeEnd;
}

/**
 * @param {string} dateStr 'YYYY-MM-DD'
 * @param {string} start 'HH:MM'
 * @param {string} end 'HH:MM'
 * @param {object} [profile] תנאי השכר של מקום העבודה; חסר → ברירות המחדל
 * @param {boolean} [isHoliday] יום חג — משתמש בתעריף החג
 */
// משך משמרת בשעות, בלי קשר לתעריף. משמש את הצלבת התלוש, שצריכה שעות
// ולא כסף — ולכן לא אמורה להיכשל על מקום עבודה בלי תעריף.
function shiftHours(start, end) {
  const s = toMin(start);
  let e = toMin(end);
  if (e <= s) e += 1440;
  return (e - s) / 60;
}

function computeSalary(dateStr, start, end, profile, isHoliday = false) {
  const p = withDefaults(profile);
  const base = baseHourlyRate(p);
  if (base == null) throw new MissingRateError();
  const weekendRate = resolveRate(p.weekendMode, p.weekendValue, base);
  const holidayRate = resolveRate(p.holidayMode, p.holidayValue, base);
  const otMultiplier = resolveRate(p.overtimeMode, p.overtimeValue, 100) / 100;

  const baseDow = dowOf(dateStr);
  let s = toMin(start);
  let e = toMin(end);
  if (e <= s) e += 1440; // חוצה חצות
  const actualH = (e - s) / 60;

  const otStart = s + p.overtimeThresholdHours * 60;
  let regBase = 0, regWk = 0, otBase = 0, otWk = 0, pay = 0;

  for (let t = s; t < e; t++) {
    const weekend = isHoliday || isWeekendMinute(baseDow, t, p);
    const rate = isHoliday ? holidayRate : weekend ? weekendRate : base;
    const isOT = t >= otStart;
    pay += (rate / 60) * (isOT ? otMultiplier : 1);
    if (isOT) weekend ? otWk++ : otBase++;
    else weekend ? regWk++ : regBase++;
  }

  return {
    salary: Math.round(pay),
    dow: baseDow,
    actualH,
    // paidH זהה ל-actualH מאז שההארכה הוסרה. השדה נשמר כי הצלבת התלוש
    // וטבלאות הלקוח קוראות אותו, והסרתו הייתה שינוי רחב בלי תועלת.
    paidH: actualH,
    isHoliday,
    regBaseH: regBase / 60,
    regWkH: regWk / 60,
    otBaseH: otBase / 60,
    otWkH: otWk / 60,
    rates: { base, weekend: weekendRate, holiday: holidayRate, otMultiplier },
  };
}

module.exports = {
  computeSalary, defaults, dowOf, resolveRate, withDefaults, baseHourlyRate, hasRate, shiftHours,
  MissingRateError, MONTHLY_HOURS, HEB_DAYS, DEFAULT_PROFILE,
};
