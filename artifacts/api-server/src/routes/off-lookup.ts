import { Router, type IRouter } from "express";
import { requireAuth } from "../middlewares/auth";
import { rateLimit } from "../middlewares/rate-limit";
import { SourceSearchError } from "../services/source-search";
import { isValidBarcode, lookupOffProduct } from "../services/off-lookup";

const router: IRouter = Router();

// GET /off-product?barcode=<8..14 цифр> — карточка товара из Open Food Facts
// для автозаполнения формы при скане. Чужих данных нет (публичная база),
// но запрос внешний — поэтому авторизация, rate-limit и SSRF-гард внутри.
router.get(
  "/off-product",
  requireAuth,
  rateLimit({
    name: "off-lookup",
    windowMs: 60_000,
    max: 30,
    key: (req) => String(req.session.userId ?? req.ip ?? "unknown"),
  }),
  async (req, res) => {
    const barcode = String(req.query.barcode ?? "");
    if (!isValidBarcode(barcode)) {
      res.status(400).json({ error: "barcode must be 8-14 digits" });
      return;
    }
    try {
      const product = await lookupOffProduct(barcode);
      res.json({ found: product !== null, product });
    } catch (error) {
      if (error instanceof SourceSearchError) {
        res.json({ found: false, product: null, sourceError: error.code });
        return;
      }
      throw error;
    }
  },
);

export default router;
