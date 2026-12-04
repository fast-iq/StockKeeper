/* eslint-disable security/detect-non-literal-fs-filename --
   Все fs-пути здесь: каталог из env/cwd (UPLOADS_DIR) и имена, пропущенные
   через строгий whitelist SAFE_NAME /^[a-f0-9]{40}\.(jpg|png|gif|webp)$/ —
   произвольный пользовательский путь в fs вызвать нельзя (traversal закрыт
   и тестом). */
import { Router, type IRouter } from "express";
import { randomBytes } from "crypto";
import { mkdirSync, existsSync, createReadStream } from "fs";
import { writeFile } from "fs/promises";
import { join, extname } from "path";
import { requireAuth } from "../middlewares/auth";
import { rateLimit } from "../middlewares/rate-limit";

const MAX_BYTES = 4 * 1024 * 1024; // 4 MiB после декодирования

// По MIME смотрим только на magic bytes — клиентскому content-type не верим.
const MAGIC: Array<{
  ext: string;
  type: string;
  test: (b: Buffer) => boolean;
}> = [
  {
    ext: "jpg",
    type: "image/jpeg",
    test: (b) =>
      b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    ext: "png",
    type: "image/png",
    test: (b) =>
      b.length > 8 &&
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47,
  },
  {
    ext: "gif",
    type: "image/gif",
    test: (b) =>
      b.length > 6 && b.subarray(0, 6).toString("latin1").startsWith("GIF8"),
  },
  {
    ext: "webp",
    type: "image/webp",
    test: (b) =>
      b.length > 12 &&
      b.subarray(0, 4).toString("latin1") === "RIFF" &&
      b.subarray(8, 12).toString("latin1") === "WEBP",
  },
];

export function uploadsDir(): string {
  const dir = process.env.UPLOADS_DIR ?? join(process.cwd(), "uploads");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

// Имя файла — 40 hex ([a-f0-9]{40} + .расширение), путь пользователю не даём.
const SAFE_NAME = /^[a-f0-9]{40}\.(jpg|png|gif|webp)$/;

const router: IRouter = Router();

// POST /uploads { dataUrl } — base64-изображение с телефона.
router.post(
  "/uploads",
  requireAuth,
  rateLimit({
    name: "uploads",
    windowMs: 60_000,
    max: 30,
    key: (req) => String(req.session.userId ?? req.ip ?? "unknown"),
  }),
  async (req, res): Promise<void> => {
    const dataUrl = String(req.body?.dataUrl ?? "");
    const m = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(
      dataUrl,
    );
    if (!m) {
      res.status(400).json({ error: "Expected a base64 image data URL" });
      return;
    }
    let buf: Buffer;
    try {
      buf = Buffer.from(m[1].replace(/\s/g, ""), "base64");
    } catch {
      res.status(400).json({ error: "Invalid base64 payload" });
      return;
    }
    if (buf.length === 0 || buf.length > MAX_BYTES) {
      res.status(400).json({ error: "Image must be between 1 byte and 4 MiB" });
      return;
    }
    const magic = MAGIC.find((c) => c.test(buf));
    if (!magic) {
      res.status(400).json({ error: "Only JPEG, PNG, GIF or WebP images" });
      return;
    }
    const name = randomBytes(20).toString("hex");
    const file = join(uploadsDir(), `${name}.${magic.ext}`);
    await writeFile(file, buf);
    res
      .status(201)
      .json({ url: `/api/uploads/${name}.${magic.ext}`, mime: magic.type });
  },
);

// GET /uploads/:name — только авторизованным; имя — 160-битный случайный
// хеш, чужие ссылки перебираются несомненно, а фото товаров вне аккаунта
// секретом не являются.
router.get("/uploads/:name", requireAuth, (req, res): void => {
  const name = String(req.params.name);
  if (!SAFE_NAME.test(name)) {
    res.sendStatus(404);
    return;
  }
  const file = join(uploadsDir(), name);
  if (!existsSync(file)) {
    res.sendStatus(404);
    return;
  }
  const ext = extname(name).slice(1).toLowerCase();
  const magic = MAGIC.find((c) => c.ext === ext);
  res.setHeader("Content-Type", magic?.type ?? "application/octet-stream");
  res.setHeader("Cache-Control", "private, max-age=86400");
  createReadStream(file).pipe(res);
});

export default router;
