// יתרת מחלה: ימי מחלה שחולצו מהתלוש מקטינים את היתרה — פעם אחת בלבד.
const { test } = require("node:test");
const assert = require("node:assert");
const { buildBalances } = require("../src/services/leave");

test("יתרה מהתלוש כבר כוללת את הניצול של אותו חודש — לא מורידים שוב", () => {
  const b = buildBalances([{ month: "2026-08", sickBalance: 10, sickDaysUsed: 2 }]);
  assert.equal(b.sick.balance, 10);
  assert.equal(b.sick.source, "payslip");
});

test("ניצול בתלוש מאוחר בלי יתרה מקטין את היתרה האחרונה הידועה", () => {
  const b = buildBalances([
    { month: "2026-07", sickBalance: 10, sickDaysUsed: 0 },
    { month: "2026-08", sickBalance: null, sickDaysUsed: 3 },
  ]);
  assert.equal(b.sick.balance, 7);
  assert.equal(b.sick.usedDays, 3);
  assert.match(b.sick.note, /3 ימי מחלה/);
});

test("בלי יתרה בשום תלוש: הניצול יורד מאומדן הצבירה", () => {
  const b = buildBalances([{ month: "2026-08", sickBalance: null, sickDaysUsed: 2 }], {}, 4); // 4×1.5=6
  assert.equal(b.sick.balance, 4);
  assert.equal(b.sick.source, "estimate");
});

test("היתרה לא יורדת מתחת לאפס", () => {
  const b = buildBalances([{ month: "2026-08", sickDaysUsed: 5 }], {}, 1);
  assert.equal(b.sick.balance, 0);
});

test("בלי תלושים — אותו אומדן כמו קודם", () => {
  const b = buildBalances([], {}, 2);
  assert.equal(b.sick.balance, 3);
  assert.equal(b.sick.usedDays, 0);
});
