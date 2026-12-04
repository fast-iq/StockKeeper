import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppLayout } from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Plus, Edit2, Trash2, Loader2, Save, X, Ruler } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

type Unit = {
  id: number;
  name: string;
  symbol: string;
  isCustom: boolean;
};

function useUnits() {
  const [units, setUnits] = useState<Unit[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const load = () => {
    setIsLoading(true);
    fetch(`${BASE}/api/units`, { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) setUnits(data);
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  };

  useEffect(() => {
    load();
  }, []);
  return { units, isLoading, reload: load };
}

function UnitForm({
  unit,
  onClose,
  onSaved,
}: {
  unit: Unit | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(unit?.name ?? "");
  const [symbol, setSymbol] = useState(unit?.symbol ?? "");

  const handleSave = async () => {
    if (!name.trim() || !symbol.trim()) return;
    setSaving(true);
    try {
      const method = unit ? "PATCH" : "POST";
      const url = unit ? `${BASE}/api/units/${unit.id}` : `${BASE}/api/units`;
      const r = await fetch(url, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), symbol: symbol.trim() }),
      });
      if (!r.ok) throw new Error("save failed");
      toast({ title: t(unit ? "units.saved" : "units.created") });
      onSaved();
      onClose();
    } catch {
      toast({ title: t("units.saveError"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 bg-muted/30 border-b border-border space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label>
            {t("units.name")} <span className="text-destructive">*</span>
          </Label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("units.namePlaceholder")}
            className="bg-background"
            autoFocus
          />
        </div>
        <div className="space-y-1.5">
          <Label>
            {t("units.symbol")} <span className="text-destructive">*</span>
          </Label>
          <Input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            placeholder={t("units.symbolPlaceholder")}
            className="bg-background"
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          onClick={handleSave}
          disabled={saving || !name.trim() || !symbol.trim()}
        >
          {saving ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <Save className="w-4 h-4 mr-2" />
          )}
          {t(unit ? "units.save" : "units.create")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          <X className="w-4 h-4 mr-1" /> {t("units.cancel")}
        </Button>
      </div>
    </div>
  );
}

function UnitRow({
  unit,
  editingId,
  setEditingId,
  onReload,
}: {
  unit: Unit;
  editingId: number | "new" | null;
  setEditingId: (v: number | "new" | null) => void;
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (!confirm(t("units.deleteConfirm", { name: unit.name }))) return;
    setDeleting(true);
    try {
      const r = await fetch(`${BASE}/api/units/${unit.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!r.ok) throw new Error("delete failed");
      toast({ title: t("units.deleted") });
      onReload();
    } catch {
      toast({ title: t("units.deleteError"), variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  if (editingId === unit.id) {
    return (
      <div>
        <UnitForm
          unit={unit}
          onClose={() => setEditingId(null)}
          onSaved={onReload}
        />
      </div>
    );
  }

  return (
    <div className="px-4 py-3 flex items-center gap-4 hover:bg-muted/20 transition-colors group">
      <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0 font-mono font-semibold text-sm text-primary">
        {unit.symbol}
      </div>
      <div className="flex-1 min-w-0">
        <div className="font-medium">{unit.name}</div>
        <div className="text-sm text-muted-foreground font-mono">
          {unit.symbol}
        </div>
      </div>
      {!unit.isCustom && (
        <Badge variant="secondary" className="shrink-0">
          {t("units.builtin")}
        </Badge>
      )}
      <div
        className={cn(
          "flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity",
          "shrink-0",
        )}
      >
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={() => setEditingId(unit.id)}
          disabled={editingId !== null || !unit.isCustom}
          title={unit.isCustom ? t("units.edit") : t("units.builtinHint")}
        >
          <Edit2 className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 hover:text-destructive"
          onClick={handleDelete}
          disabled={deleting || !unit.isCustom}
          title={unit.isCustom ? t("units.delete") : t("units.builtinHint")}
        >
          {deleting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Trash2 className="w-3.5 h-3.5" />
          )}
        </Button>
      </div>
    </div>
  );
}

export default function UnitsPage() {
  const { t } = useTranslation();
  const { units, isLoading, reload } = useUnits();
  const [editingId, setEditingId] = useState<number | "new" | null>(null);

  return (
    <ProtectedRoute>
      <AppLayout>
        <div className="flex-1 overflow-y-auto p-6 md:p-8">
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-3xl font-bold tracking-tight">
                  {t("units.title")}
                </h1>
                <p className="text-muted-foreground mt-1">
                  {t("units.subtitle")}
                </p>
              </div>
              <Button
                onClick={() => setEditingId("new")}
                disabled={editingId === "new"}
              >
                <Plus className="w-4 h-4 mr-2" /> {t("units.add")}
              </Button>
            </div>

            <div className="bg-card rounded-xl border border-border overflow-hidden">
              {isLoading ? (
                <div className="p-8 flex justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {editingId === "new" && (
                    <UnitForm
                      unit={null}
                      onClose={() => setEditingId(null)}
                      onSaved={reload}
                    />
                  )}
                  {units.length === 0 && editingId !== "new" && (
                    <div className="p-8 text-center text-muted-foreground">
                      <Ruler className="w-8 h-8 mx-auto mb-3 opacity-30" />
                      <p>{t("units.empty")}</p>
                      <p className="text-sm mt-1">{t("units.emptyHint")}</p>
                    </div>
                  )}
                  {units.map((unit) => (
                    <UnitRow
                      key={unit.id}
                      unit={unit}
                      editingId={editingId}
                      setEditingId={setEditingId}
                      onReload={reload}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </AppLayout>
    </ProtectedRoute>
  );
}
