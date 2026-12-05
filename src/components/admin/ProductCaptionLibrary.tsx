import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { Input } from "../ui/input";
import { Trash2, Save, Loader2, CheckCircle2, PenLine } from "lucide-react";

/**
 * OWNER'S CAPTION LIBRARY — up to 5 rotating captions per product.
 *
 * A caption written here costs ZERO AI calls when that product posts, and the
 * rotation means a feed never shows the identical caption on consecutive days.
 * The owner can refresh the hashtag pool independently of the caption body.
 */

const SLOTS = [0, 1, 2, 3, 4];

export function ProductCaptionLibrary({
  productId,
  adminPassword,
}: {
  productId: Id<"products">;
  productName: string;
  adminPassword: string;
}) {
  const captions = useQuery(api.captionLibrary.listProductCaptions, { productId });
  const upsert = useMutation(api.captionLibrary.upsertProductCaption);
  const remove = useMutation(api.captionLibrary.deleteProductCaption);

  const [drafts, setDrafts] = useState<Record<number, { caption: string; hashtags: string; cta: string }>>({});
  const [busy, setBusy] = useState(false);
  const [savedSlot, setSavedSlot] = useState<number | null>(null);

  const bySlot = new Map((captions ?? []).map((c) => [c.slot, c]));

  const save = async (slot: number) => {
    const d = drafts[slot];
    if (!d || !d.caption.trim()) return;
    setBusy(true);
    setSavedSlot(null);
    try {
      await upsert({
        adminPassword,
        productId,
        slot,
        caption: d.caption,
        hashtags: d.hashtags
          .split(/[\s,]+/)
          .map((h) => h.trim())
          .filter(Boolean),
        whatsappCta: d.cta.trim() || undefined,
      });
      setDrafts((p) => {
        const next = { ...p };
        delete next[slot];
        return next;
      });
      setSavedSlot(slot);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-emerald-200/50 bg-emerald-500/5 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-sm font-bold text-foreground">Caption library</h4>
          <p className="text-[11px] text-muted-foreground">
            Up to 5 rotating captions. Posts about this product use them instead of AI —{" "}
            <strong className="text-emerald-700">zero AI cost</strong>.
          </p>
        </div>
        <span className="text-xs font-bold text-emerald-700">
          {bySlot.size}/{SLOTS.length}
        </span>
      </div>

      {SLOTS.map((slot) => {
        const existing = bySlot.get(slot);
        const draft = drafts[slot];
        const value = draft ?? {
          caption: existing?.caption ?? "",
          hashtags: (existing?.hashtags ?? []).map((h) => h.replace(/^#/, "")).join(" "),
          cta: existing?.whatsappCta ?? "",
        };
        const dirty = !!draft;

        return (
          <div key={slot} className="rounded-lg border border-border/60 bg-background/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                Slot {slot + 1}
                {existing && (
                  <span className="ml-2 normal-case font-normal text-muted-foreground/80">
                    used {existing.usageCount ?? 0}×
                    {existing.lastUsedAt
                      ? ` · last ${new Date(existing.lastUsedAt).toLocaleDateString()}`
                      : " · never used yet"}
                  </span>
                )}
              </span>
              {existing && (
                <button
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await remove({ adminPassword, captionId: existing._id });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="text-red-500 hover:text-red-700"
                  title="Delete this caption"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <Textarea
              value={value.caption}
              onChange={(e) =>
                setDrafts((p) => ({ ...p, [slot]: { ...value, caption: e.target.value } }))
              }
              placeholder={
                existing ? "" : "Write a caption in your own voice — it will be used as-is."
              }
              rows={3}
              className="text-xs"
            />

            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Input
                value={value.hashtags}
                onChange={(e) =>
                  setDrafts((p) => ({ ...p, [slot]: { ...value, hashtags: e.target.value } }))
                }
                placeholder="hashtags, space separated (no # needed)"
                className="text-xs"
              />
              <Input
                value={value.cta}
                onChange={(e) =>
                  setDrafts((p) => ({ ...p, [slot]: { ...value, cta: e.target.value } }))
                }
                placeholder="CTA (optional)"
                className="text-xs w-40"
              />
            </div>

            {(dirty || !existing) && value.caption.trim() ? (
              <Button
                size="sm"
                onClick={() => save(slot)}
                disabled={busy}
                className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                {busy ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : savedSlot === slot ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <Save className="h-3 w-3" />
                )}
                {existing ? "Update" : "Add caption"}
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Single-card entry point for the admin panel: pick a product, manage its
 * five caption slots. Kept self-contained so it can be dropped into the
 * Products tab without threading state through the existing per-row markup.
 */
export function ProductCaptionManager({ adminPassword }: { adminPassword: string }) {
  const products = useQuery(api.products.list);
  const stats = useQuery(api.captionLibrary.captionLibraryStats);
  const [selected, setSelected] = useState<Id<"products"> | null>(null);
  const [open, setOpen] = useState(false);

  const list = (products ?? []) as unknown as Array<{ _id: Id<"products">; name: string }>;
  const current = selected ?? list[0]?._id ?? null;

  return (
    <div className="glass-card rounded-2xl p-6 border border-emerald-400/30">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
          <PenLine className="h-5 w-5 text-emerald-600" />
          Caption Library
        </h3>
        {stats && (
          <span className="text-xs font-semibold text-muted-foreground">
            {stats.productsWithCaptions} product{stats.productsWithCaptions === 1 ? "" : "s"} covered ·{" "}
            {stats.totalCaptions} captions
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Write up to 5 captions per product. Posts about that product then use{" "}
        <strong className="text-emerald-700">your copy instead of AI</strong> — no Gemini cost — and the
        rotation keeps the same caption from going out every day. Hashtags are editable on their own, so
        you can refresh them without rewriting the caption.
      </p>

      <div className="flex flex-wrap gap-2 items-center">
        <select
          value={current ?? ""}
          onChange={(e) => {
            setSelected(e.target.value as Id<"products">);
            setOpen(true);
          }}
          className="rounded-lg border border-border bg-background px-3 py-2 text-sm min-w-64"
        >
          {list.map((p) => (
            <option key={p._id} value={p._id}>
              {p.name}
            </option>
          ))}
        </select>
        <Button variant="outline" size="sm" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide captions" : "Edit captions"}
        </Button>
      </div>

      {open && current ? (
        <div className="mt-4">
          <ProductCaptionLibrary
            productId={current}
            productName={list.find((p) => p._id === current)?.name ?? ""}
            adminPassword={adminPassword}
          />
        </div>
      ) : null}
    </div>
  );
}
