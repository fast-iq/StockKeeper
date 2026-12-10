import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Дисковый кэш фото товаров, скачанных через SSRF-гардированный прокси
 * (`GET /data-sources/photo`). Каталоги вроде krepika.ru хотлинк-защищают
 * картинки и банит по IP при частых запросах — поэтому фото качаем один раз
 * и храним на диске; к ремоте ходим только при промахе кэша.
 *
 * Хранилище: подпапка `photo-cache` внутри卷 `uploads` (см. compose.yaml),
 * которая переживает пересоздание контейнера API.
 *
 * Имя файла: sha256(url) + расширение по content-type (jpg/png/gif/webp).
 * Соседущий `.meta` файл содержит content-type и время записи (ISO).
 */

const PHOTO_CACHE_DIR = join(
  process.env.UPLOADS_DIR ?? "/app/uploads",
  "photo-cache",
);

// TTL кэша: фото товаров меняются редко — по умолчанию 7 дней.
const CACHE_TTL_MS = Number(
  process.env.PHOTO_CACHE_TTL_MS ?? 7 * 24 * 60 * 60 * 1000,
);

type CacheEntry = {
  url: string;
  contentType: string;
  storedAt: string; // ISO
};

/** sha256(url) — hex, используется как имя файла кэша. */
function cacheKey(url: string): string {
  return createHash("sha256").update(url, "utf8").digest("hex");
}

function imageExt(contentType: string): string {
  const m = /^image\/([a-zA-Z0-9.+-]+)$/.exec(
    contentType.trim().split(";")[0] ?? "",
  );
  if (!m) return ".bin";
  const ext = m[1].toLowerCase();
  if (ext === "jpeg") return ".jpg";
  return `.${ext}`;
}

async function ensureDir(): Promise<void> {
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  await mkdir(PHOTO_CACHE_DIR, { recursive: true });
}

/** Проверить кэш: вернуть { body, contentType } если запись есть и не истёк TTL. */
export async function getCachedPhoto(
  url: string,
): Promise<{ body: Buffer; contentType: string } | null> {
  try {
    await ensureDir();
    const key = cacheKey(url);
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const dirFiles = await readdir(PHOTO_CACHE_DIR);
    const [metaRaw, dataFile] = await Promise.all([
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      readFile(join(PHOTO_CACHE_DIR, `${key}.meta`), "utf8").catch(() => null),
      Promise.resolve(dirFiles).then((files) =>
        files.find((f) => f.startsWith(`${key}.`) && !f.endsWith(".meta")),
      ),
    ]);
    if (!metaRaw || !dataFile) return null;

    const meta = JSON.parse(metaRaw) as CacheEntry;
    const storedAt = new Date(meta.storedAt).getTime();
    if (isNaN(storedAt) || Date.now() - storedAt > CACHE_TTL_MS) return null;

    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const body = await readFile(join(PHOTO_CACHE_DIR, dataFile));
    return { body, contentType: meta.contentType };
  } catch {
    return null;
  }
}

/** Положить фото в кэш (тело как Buffer, content-type из upstream). */
export async function storeCachedPhoto(
  url: string,
  body: Uint8Array,
  contentType: string,
): Promise<void> {
  try {
    await ensureDir();
    const key = cacheKey(url);
    const ext = imageExt(contentType);
    const dataFile = `${key}${ext}`;
    const meta: CacheEntry = {
      url,
      contentType,
      storedAt: new Date().toISOString(),
    };
    await Promise.all([
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      writeFile(join(PHOTO_CACHE_DIR, dataFile), Buffer.from(body)),
      // eslint-disable-next-line security/detect-non-literal-fs-filename
      writeFile(
        join(PHOTO_CACHE_DIR, `${key}.meta`),
        JSON.stringify(meta),
        "utf8",
      ),
    ]);
  } catch {
    // Кэш не критичен — при ошибке записи просто не кэшируем.
  }
}

/** Удалить записи старше TTL. Вызывать при старте и/или периодически. */
export async function cleanupExpiredCache(): Promise<void> {
  try {
    await ensureDir();
    const now = Date.now();
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const files = await readdir(PHOTO_CACHE_DIR);
    const metaFiles = files.filter((f) => f.endsWith(".meta"));
    for (const mf of metaFiles) {
      try {
        // eslint-disable-next-line security/detect-non-literal-fs-filename
        const metaRaw = await readFile(join(PHOTO_CACHE_DIR, mf), "utf8");
        const meta = JSON.parse(metaRaw) as CacheEntry;
        const storedAt = new Date(meta.storedAt).getTime();
        if (isNaN(storedAt) || now - storedAt > CACHE_TTL_MS) {
          const key = mf.replace(".meta", "");
          const dataFile = files.find(
            (f) => f.startsWith(`${key}.`) && f !== mf,
          );
          // eslint-disable-next-line security/detect-non-literal-fs-filename
          await unlink(join(PHOTO_CACHE_DIR, mf));
          if (dataFile) {
            // eslint-disable-next-line security/detect-non-literal-fs-filename
            await unlink(join(PHOTO_CACHE_DIR, dataFile));
          }
        }
      } catch {
        // Битый meta-файл — удаляем его и возможный дата-файл.
        try {
          // eslint-disable-next-line security/detect-non-literal-fs-filename
          await unlink(join(PHOTO_CACHE_DIR, mf));
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    // Кэш не критичен.
  }
}
