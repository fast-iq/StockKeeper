import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Smartphone } from "lucide-react";
import { format } from "date-fns";
import { ru as ruLocale, enUS } from "date-fns/locale";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";

// The Android workflow publishes every main-branch debug build into a rolling
// GitHub release; its assets are public, so the button works without any
// GitHub auth. Metadata (date/size) is a best-effort enhancement only.
const RELEASE_REPO = "fast-iq/StockKeeper";
const RELEASE_TAG = "latest-apk";
const APK_ASSET = "stockkeeper-debug.apk";
const APK_DOWNLOAD_URL = `https://github.com/${RELEASE_REPO}/releases/download/${RELEASE_TAG}/${APK_ASSET}`;
const RELEASE_PAGE_URL = `https://github.com/${RELEASE_REPO}/releases/tag/${RELEASE_TAG}`;
const META_TIMEOUT_MS = 10_000;

type ApkInfo = { size: number; publishedAt: string };

export function AndroidAppDownload() {
  const { t, i18n } = useTranslation();
  const [info, setInfo] = useState<ApkInfo | null>(null);
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    // QR ведёт на тот же публичный URL ассета, что и кнопка: камера телефона
    // открывает его и сразу скачивает APK. Генерация локальная (без внешних
    // QR-сервисов); чёрный на белом — сканерам нужен контраст независимо от темы.
    QRCode.toDataURL(APK_DOWNLOAD_URL, {
      width: 320,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then(setQr)
      .catch(() => setQr(null));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(
      () => controller.abort(),
      META_TIMEOUT_MS,
    );
    fetch(
      `https://api.github.com/repos/${RELEASE_REPO}/releases/tags/${RELEASE_TAG}`,
      { signal: controller.signal },
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((release) => {
        const assets: Array<{ name?: string; size?: number }> =
          release?.assets ?? [];
        const asset = assets.find((entry) => entry?.name === APK_ASSET);
        if (asset && typeof asset.size === "number" && release?.published_at) {
          setInfo({ size: asset.size, publishedAt: release.published_at });
        }
      })
      .catch(() => {
        // The download button links straight to the public release asset,
        // so metadata failures must not block or warn.
      });
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);

  const meta = info
    ? t("androidApp.buildInfo", {
        size: `${(info.size / (1024 * 1024)).toFixed(1)} MB`,
        date: format(
          new Date(info.publishedAt),
          i18n.language === "ru" ? "d MMM yyyy, HH:mm" : "MMM d, yyyy, HH:mm",
          { locale: i18n.language === "ru" ? ruLocale : enUS },
        ),
      })
    : null;

  return (
    <div
      className="bg-card rounded-xl border border-border overflow-hidden"
      data-testid="section-android-app"
    >
      <div className="px-4 py-4 border-b border-border flex items-center gap-2 sm:px-6">
        <Smartphone className="w-4 h-4 text-muted-foreground" />
        <h2 className="font-semibold">{t("androidApp.title")}</h2>
      </div>
      <div className="p-4 space-y-3 sm:p-6">
        <p className="text-sm text-muted-foreground">
          {t("androidApp.description")}
        </p>
        {meta && (
          <p
            className="text-xs text-muted-foreground"
            data-testid="android-app-meta"
          >
            {meta}
          </p>
        )}
        <div className="flex flex-wrap items-start gap-4">
          {qr && (
            <div className="hidden md:flex flex-col items-center gap-1.5">
              <img
                src={qr}
                width={144}
                height={144}
                alt={t("androidApp.qrAlt")}
                data-testid="apk-qr-code"
                className="w-36 h-36 rounded-lg bg-white p-1.5"
              />
              <p className="text-xs text-muted-foreground max-w-36 text-center">
                {t("androidApp.qrHint")}
              </p>
            </div>
          )}
          <Button
            asChild
            className="w-full md:w-auto px-8"
            data-testid="button-download-apk"
          >
            <a
              href={APK_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Download className="w-4 h-4 mr-2" />
              {t("androidApp.download")}
            </a>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("androidApp.note")}{" "}
          <a
            className="underline"
            href={RELEASE_PAGE_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("androidApp.releasePage")}
          </a>
        </p>
      </div>
    </div>
  );
}
