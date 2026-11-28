const router = require("express").Router();
const ah = require("../utils/asyncHandler");
const auth = require("../middleware/auth");
const { validateBody } = require("../middleware/validate");
const schemas = require("../validation/schemas");
const c = require("../controllers/workdayController");

router.use(auth); // כל הנתיבים כאן דורשים התחברות

router.get("/", ah(c.list));
router.post("/", validateBody(schemas.workdayUpsert), ah(c.upsert));
router.delete("/:date", ah(c.remove));

module.exports = router;
