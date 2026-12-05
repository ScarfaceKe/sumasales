import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { motion } from "framer-motion";
import { Loader2, Lock, RotateCcw, Tag, X } from "lucide-react";
import { api } from "../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { describeError } from "@/lib/friendlyErrors";

/**
 * SET YOUR OWN PRICES — premium distributors only.
 *
 * Owner's rule: "on the online store … someone can alter the prices for
 * themselves … the prices can be changed for that particular distributor."
 *
 * Every price saved here lands on THIS shop (`miniStores.priceOverrides`).
 * The shared catalogue price (`products.price`) is never written, so another
 * distributor's shop and the public catalogue keep their own numbers. Leaving
 * a box empty (or hitting Reset) puts the product back on the catalogue price.
 */
export default function StorePricesDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const editor = useQuery(api.miniStore.getStorePriceEditor);
  const setPrice = useMutation(api.miniStore.setStoreProductPrice);
  // Only what this session has typed. Rows start from the saved server state,
  // so a reactive query refresh never overwrites a half-typed price.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const save = async (productId: string, name: string, value: string) => {
    setSavingId(productId);
    try {
      const res = await setPrice({ productId: productId as never, price: value });
      toast.success(
        res.price
          ? `${name}: your price is now ${res.price}`
          : `${name}: back to the catalogue price`,
      );
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[productId];
        return next;
      });
    } catch (err) {
      // describeError returns a headline + explanation; ConvexError payloads
      // (our own refusals) keep their exact wording.
      const friendly = describeError(err);
      toast.error(friendly.title, { description: friendly.message });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        onClick={(e) => e.stopPropagation()}
        className="glass-strong flex max-h-[88vh] w-full max-w-xl flex-col rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/20 p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
              <Tag className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-foreground">Your store prices</h3>
              <p className="text-xs text-muted-foreground">
                Only your shop. The catalogue and other distributors stay unchanged.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 transition-colors hover:bg-white/40"
          >
            <X className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {editor === undefined ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : !editor.unlocked ? (
            <div className="space-y-3 text-center">
              <Lock className="mx-auto h-8 w-8 text-amber-500" />
              <p className="text-sm font-semibold text-foreground">
                Setting your own prices is a Premium feature
              </p>
              <p className="text-xs text-muted-foreground">
                Your storefront, its catalogue and its prices unlock with Premium + AI.
              </p>
              <Button
                onClick={() => {
                  onClose();
                  navigate("/chamber");
                }}
                className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
              >
                See Premium
              </Button>
            </div>
          ) : editor.rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Choose the products you sell first — then you can price them here.
            </p>
          ) : (
            <div className="space-y-3">
              {editor.rows.map((row) => {
                const saved = row.customPrice ? (row.price ?? "") : "";
                const value = drafts[row.productId] ?? saved;
                const saving = savingId === row.productId;
                const dirty = value !== saved;
                return (
                  <div
                    key={row.productId}
                    className="glass-card rounded-xl border border-white/30 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground">{row.name}</p>
                      {row.customPrice ? (
                        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                          Your price
                        </span>
                      ) : (
                        <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Catalogue
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Catalogue price: {row.cataloguePrice || "not set"}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <Input
                        value={value}
                        onChange={(e) =>
                          setDrafts((prev) => ({ ...prev, [row.productId]: e.target.value }))
                        }
                        placeholder={row.cataloguePrice || "e.g. KSh 1,500"}
                        className="glass-input h-10 rounded-xl"
                        aria-label={`Your price for ${row.name}`}
                      />
                      <Button
                        onClick={() =>
                          void save(row.productId, row.name, value.trim())
                        }
                        disabled={saving || !dirty}
                        className="h-10 shrink-0 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
                      >
                        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
                      </Button>
                      {row.customPrice && (
                        <button
                          onClick={() => void save(row.productId, row.name, "")}
                          disabled={saving}
                          title="Use the catalogue price again"
                          aria-label={`Reset ${row.name} to the catalogue price`}
                          className="h-10 shrink-0 rounded-xl px-2 text-muted-foreground transition-colors hover:bg-white/40 hover:text-foreground disabled:opacity-50"
                        >
                          <RotateCcw className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t border-white/20 p-4">
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Your price is what customers see on your store link and what the AI quotes
            in your DMs. Leave a box empty to sell at the catalogue price.
          </p>
        </div>
      </motion.div>
    </div>
  );
}
