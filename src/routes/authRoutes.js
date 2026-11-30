const router = require("express").Router();
const ah = require("../utils/asyncHandler");
const auth = require("../middleware/auth");
const { validateBody } = require("../middleware/validate");
const { loginLimiter, registerLimiter, passwordResetLimiter } = require("../middleware/security");
const schemas = require("../validation/schemas");
const c = require("../controllers/authController");

// סדר ה-middleware מכוון: קודם הגבלת קצב (הכי זול לבדוק), אחר כך בדיקת
// צורת הגוף, ורק אז ה-controller שפונה למסד ומריץ bcrypt.
router.post("/register", registerLimiter, validateBody(schemas.register), ah(c.register));
router.post("/login", loginLimiter, validateBody(schemas.login), ah(c.login));
router.get("/me", auth, ah(c.me));
router.post("/forgot-password", passwordResetLimiter, validateBody(schemas.forgotPassword), ah(c.requestPasswordReset));
router.post("/reset-password", passwordResetLimiter, validateBody(schemas.resetPassword), ah(c.resetPassword));

module.exports = router;
