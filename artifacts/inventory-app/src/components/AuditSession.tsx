import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export type AuditSession = {
  id: number;
  locationId: number | null;
  note: string | null;
  startedAt: string;
};
export type AuditSessionSummary = {
  id: number;
  locationId: number | null;
  locationName: string | null;
  note: string | null;
  startedAt: string;
  endedAt: string | null;
  checked: number;
  found: number;
  missing: number;
};
export type AuditSessionDetail = AuditSessionSummary & {
  diff: {
    expected: number;
    foundInPlace: number;
    missing: number;
    unchecked: { id: number; name: string }[];
    offSite: {
      itemId: number | null;
      itemName: string;
      result: "found" | "missing";
    }[];
  } | null;
  entries: {
    id: number;
    itemId: number | null;
    itemName: string;
    result: "found" | "missing";
    quantity: number | null;
    createdAt: string;
  }[];
};

async function api<T>(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; data: T | null }> {
  const res = await fetch(`${BASE}/api${path}`, {
    credentials: "include",
    headers: { "content-type": "application/json" },
    ...init,
  });
  if (res.status === 204) return { status: 204, data: null };
  const data = (await res.json().catch(() => null)) as T | null;
  return { status: res.status, data };
}

// Одна активная сессия обхода; отметки чек-листа пишутся в неё, история
// остаётся после завершения. Все запросы — тот же fetch-стиль, что /adjust.
export function useAuditSession(auditMode: boolean) {
  const [session, setSession] = useState<AuditSession | null>(null);

  useEffect(() => {
    if (!auditMode) return;
    let disposed = false;
    void (async () => {
      const r = await api<AuditSession>("/audit-sessions/current");
      if (!disposed) setSession(r.status === 204 ? null : r.data);
    })();
    return () => {
      disposed = true;
    };
  }, [auditMode]);

  const start = useCallback(async (locationId: number | undefined) => {
    const r = await api<AuditSession>("/audit-sessions", {
      method: "POST",
      body: JSON.stringify({ locationId: locationId ?? null }),
    });
    if (r.status === 201) setSession(r.data);
    else if (r.status === 409) {
      const c = await api<AuditSession>("/audit-sessions/current");
      setSession(c.data);
    }
    return r.status;
  }, []);

  const end = useCallback(async () => {
    const r = await api<AuditSessionSummary>("/audit-sessions/current/end", {
      method: "POST",
    });
    if (r.status === 200) setSession(null);
    return r.data;
  }, []);

  const record = useCallback(
    (itemId: number, result: "found" | "missing", quantity: number | null) => {
      if (!session) return;
      void api("/audit-sessions/current/entry", {
        method: "POST",
        body: JSON.stringify({ itemId, result, quantity }),
      });
    },
    [session],
  );

  return { session, start, end, record };
}

export function AuditSessionBar({
  hook,
  locationId,
}: {
  hook: ReturnType<typeof useAuditSession>;
  locationId: number | undefined;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sessions, setSessions] = useState<AuditSessionSummary[] | null>(null);
  const [detail, setDetail] = useState<AuditSessionDetail | null>(null);

  const openHistory = async () => {
    setHistoryOpen(true);
    setDetail(null);
    const r = await api<AuditSessionSummary[]>("/audit-sessions");
    setSessions(r.data ?? []);
  };

  const openDetail = async (id: number) => {
    const r = await api<AuditSessionDetail>(`/audit-sessions/${id}`);
    setDetail(r.data);
  };

  const endSession = async () => {
    const summary = await hook.end();
    if (summary) {
      toast({
        title: t("audit.sessionEndedToast", {
          checked: summary.checked,
          found: summary.found,
          missing: summary.missing,
        }),
      });
    }
  };

  return (
    <>
      {hook.session ? (
        <>
          <span
            className="text-xs text-muted-foreground"
            data-testid="audit-session-active"
          >
            {t("audit.sessionActive", {
              time: new Date(hook.session.startedAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
            })}
          </span>
          <Button size="sm" variant="outline" onClick={() => void endSession()}>
            {t("audit.sessionEnd")}
          </Button>
        </>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={locationId == null}
          onClick={() => void hook.start(locationId)}
        >
          {t("audit.sessionStart")}
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        aria-label={t("audit.sessionHistory")}
        onClick={() => void openHistory()}
      >
        <History className="h-4 w-4" />
      </Button>
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("audit.historyTitle")}</DialogTitle>
            <DialogDescription>{t("audit.historyHint")}</DialogDescription>
          </DialogHeader>
          {!sessions ? (
            <p className="text-sm text-muted-foreground">…</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("audit.historyEmpty")}
            </p>
          ) : (
            <ul className="space-y-1" data-testid="audit-history-list">
              {sessions.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/50"
                    onClick={() => void openDetail(s.id)}
                  >
                    <span className="font-medium">
                      {new Date(s.startedAt).toLocaleString([], {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>{" "}
                    <span className="text-muted-foreground">
                      {s.locationName ?? "—"} ·{" "}
                      {t("audit.histChecked", { n: s.checked })} ·{" "}
                      <span className="text-emerald-600">
                        {s.found} {t("audit.histFound")}
                      </span>{" "}
                      ·{" "}
                      <span className="text-destructive">
                        {s.missing} {t("audit.histMissing")}
                      </span>
                      {s.endedAt === null ? ` · ${t("audit.histActive")}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {detail && (
            <div className="border-t border-border pt-2">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">
                {new Date(detail.startedAt).toLocaleString([], {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
              <ul className="max-h-56 space-y-0.5 overflow-y-auto text-sm">
                {detail.entries.map((e) => (
                  <li key={e.id} className="flex items-center justify-between">
                    <span className="truncate">{e.itemName}</span>
                    <span
                      className={
                        e.result === "found"
                          ? "text-emerald-600 shrink-0"
                          : "text-destructive shrink-0"
                      }
                    >
                      {e.result === "found"
                        ? `✓${e.quantity != null ? ` ${e.quantity}` : ""}`
                        : `✗ ${t("audit.histMissing")}`}
                    </span>
                  </li>
                ))}
              </ul>
              {detail.diff && detail.diff.unchecked.length > 0 && (
                <div className="mt-2 text-xs text-muted-foreground">
                  <span
                    data-testid="audit-diff-unchecked"
                    className="font-medium"
                  >
                    {t("audit.histUnchecked", {
                      n: detail.diff.unchecked.length,
                    })}
                  </span>{" "}
                  {detail.diff.unchecked.map((u) => u.name).join(", ")}
                </div>
              )}
              <div className="mt-2">
                <a
                  href={`${BASE}/api/audit-sessions/${detail.id}/export`}
                  download
                  data-testid="audit-export-csv"
                >
                  <Button variant="outline" size="sm">
                    <Download className="w-3.5 h-3.5 mr-1.5" />
                    {t("audit.exportCsv")}
                  </Button>
                </a>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
