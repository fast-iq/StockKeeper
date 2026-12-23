import { useCallback, useRef, useState } from "react";
import { ImageUp, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

// Декод штрихкода с фото (галерея/файл). Работает и в браузере, и в APK:
// файл читается WebView'ом и декодируется zxing'ом в JS — камерный
// нативный плагин для этого не нужен.
export function BarcodeImageButton({
  onScan,
}: {
  onScan: (value: string) => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const decode = useCallback(
    async (file: File) => {
      setBusy(true);
      try {
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("no 2d context");
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close?.();
        const { data, width, height } = ctx.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        );
        // Lazy loading держит декодер вне обычного бандла списка.
        const {
          RGBLuminanceSource,
          BinaryBitmap,
          HybridBinarizer,
          MultiFormatReader,
        } = await import("@zxing/library");
        // RGBLuminanceSource принимает яркость (или Int32 ARGB), но не
        // RGBA-массив из canvas — пересчитываем по ITU-R BT.601.
        const size = width * height;
        const luminances = new Uint8ClampedArray(size);
        for (let i = 0, p = 0; i < size; i++, p += 4) {
          luminances[i] =
            (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        }
        const source = new RGBLuminanceSource(luminances, width, height);
        const bitmap2 = new BinaryBitmap(new HybridBinarizer(source));
        // Пустой Map обязателен: decode(bitmap) без hints не инициализирует
        // список декодеров в zxing 0.23 (this.readers остаётся undefined).
        const result = new MultiFormatReader().decode(bitmap2, new Map());
        const value = result?.getText?.();
        if (value) {
          onScan(value);
        } else {
          toast({
            variant: "destructive",
            description: t("barcodeScanner.photoNotFound"),
          });
        }
      } catch {
        toast({
          variant: "destructive",
          description: t("barcodeScanner.photoNotFound"),
        });
      } finally {
        setBusy(false);
      }
    },
    [onScan, t, toast],
  );

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-11 w-11 shrink-0"
        title={t("barcodeScanner.fromPhoto")}
        aria-label={t("barcodeScanner.fromPhoto")}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : (
          <ImageUp className="h-5 w-5" />
        )}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        data-testid="barcode-image-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void decode(file);
        }}
      />
    </>
  );
}
