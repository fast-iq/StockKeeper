// Фича 12: 2FA TOTP включается/выключается в настройках (тумблер).
// Секрет выдаёт сервер (base32 + otpauth:// URI — вводится вручную или через
// ссылку в authenticator-приложение), включение — только после верного кода.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetMe,
  getGetMeQueryKey,
  useSetupTotp,
  useEnableTotp,
  useDisableTotp,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ShieldCheck, ShieldOff, Loader2, Copy, Check } from "lucide-react";

export function TotpSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: user } = useGetMe();
  const setupTotp = useSetupTotp();
  const enableTotp = useEnableTotp();
  const disableTotp = useDisableTotp();

  const [secret, setSecret] = useState<string | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const enabled = !!user?.totpEnabled;
  const busy =
    setupTotp.isPending || enableTotp.isPending || disableTotp.isPending;

  const refreshMe = () =>
    qc.invalidateQueries({ queryKey: getGetMeQueryKey() });

  const start = async () => {
    setError(null);
    try {
      const r = await setupTotp.mutateAsync();
      setSecret(r.secret);
      setUri(r.otpauthUri);
      setCode("");
    } catch {
      setError(t("totp.setupFailed"));
    }
  };

  const copy = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* буфер недоступен — секрет виден на экране */
    }
  };

  const enable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await enableTotp.mutateAsync({ data: { code: code.trim() } });
      setSecret(null);
      setUri(null);
      setCode("");
      refreshMe();
    } catch (err) {
      setError(
        (err as { data?: { error?: string } })?.data?.error ||
          t("totp.invalidCode"),
      );
    }
  };

  const disable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await disableTotp.mutateAsync({ data: { code: code.trim() } });
      setCode("");
      refreshMe();
    } catch (err) {
      setError(
        (err as { data?: { error?: string } })?.data?.error ||
          t("totp.invalidCode"),
      );
    }
  };

  return (
    <section className="space-y-3" data-testid="totp-settings">
      <div className="flex items-center gap-2">
        {enabled ? (
          <ShieldCheck className="w-5 h-5 text-green-500" />
        ) : (
          <ShieldOff className="w-5 h-5 text-muted-foreground" />
        )}
        <h2 className="text-lg font-semibold">{t("totp.title")}</h2>
      </div>
      <p className="text-sm text-muted-foreground">{t("totp.description")}</p>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}

      {enabled ? (
        <form onSubmit={disable} className="space-y-3 max-w-xs">
          <div className="space-y-1">
            <Label htmlFor="totp-disable-code">{t("totp.codeLabel")}</Label>
            <Input
              id="totp-disable-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              maxLength={6}
              placeholder="123456"
              disabled={busy}
              className="font-mono tracking-widest"
              data-testid="input-totp-disable"
            />
          </div>
          <Button type="submit" variant="destructive" disabled={busy}>
            {disableTotp.isPending ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : null}
            {t("totp.disable")}
          </Button>
        </form>
      ) : !secret ? (
        <Button
          type="button"
          variant="outline"
          onClick={start}
          disabled={busy}
          data-testid="button-totp-start"
        >
          {setupTotp.isPending ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <ShieldCheck className="w-4 h-4 mr-2" />
          )}
          {t("totp.enable")}
        </Button>
      ) : (
        <form onSubmit={enable} className="space-y-3">
          <div className="space-y-1">
            <p className="text-sm">{t("totp.secretLabel")}</p>
            <div className="flex items-center gap-2">
              <code className="px-2 py-1 rounded bg-muted font-mono text-sm break-all">
                {secret}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={copy}
                aria-label={t("totp.copy")}
              >
                {copied ? (
                  <Check className="w-4 h-4 text-green-500" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </Button>
            </div>
            {uri && (
              <p className="text-xs text-muted-foreground break-all">
                {t("totp.orOpen")}{" "}
                <a
                  href={uri}
                  className="text-primary underline"
                  data-testid="link-otpauth"
                >
                  otpauth://
                </a>
              </p>
            )}
          </div>
          <div className="space-y-1 max-w-xs">
            <Label htmlFor="totp-enable-code">{t("totp.codeLabel")}</Label>
            <Input
              id="totp-enable-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              maxLength={6}
              placeholder="123456"
              disabled={busy}
              className="font-mono tracking-widest"
              data-testid="input-totp-enable"
            />
          </div>
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={busy}
              data-testid="button-totp-enable"
            >
              {enableTotp.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : null}
              {t("totp.confirmEnable")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSecret(null);
                setUri(null);
              }}
              disabled={busy}
            >
              {t("totp.cancel")}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
