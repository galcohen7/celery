const prisma = require("../config/db");
const { buildBalances } = require("../services/leave");

// GET /api/leave/balance
async function balance(req, res) {
  const [payslips, wage, months] = await Promise.all([
    prisma.payslipAnalysis.findMany({ where: { userId: req.userId }, orderBy: { month: "asc" } }),
    prisma.job.findFirst({ where: { userId: req.userId, isActive: true, archivedAt: null } }),
    prisma.workDay.findMany({ where: { userId: req.userId }, select: { date: true } }),
  ]);
  // חודשים שיש בהם לפחות יום עבודה אחד ביומן
  const monthsWorked = new Set(months.map((d) => d.date.slice(0, 7))).size;
  res.json(buildBalances(payslips, wage || {}, monthsWorked));
}

module.exports = { balance };
