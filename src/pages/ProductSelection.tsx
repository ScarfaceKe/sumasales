import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useMutation } from "convex/react";
import { useStableQuery } from "@/hooks/useStableQuery";
import { api } from "../convex/_generated/api";
import { useNavigate, useSearchParams } from "react-router";
import { motion } from "framer-motion";
import {
  CheckCircle,
  ShoppingBag,
  ArrowRight,
  Sparkles,
  Info,
  AlertCircle,
  Lock,
  Tag,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/ui/button";
import type { Id } from "../convex/_generated/dataModel";
import { toast } from "sonner";
import { describeError } from "@/lib/friendlyErrors";
import {
  clearProductDraft,
  loadProductDraft,
  saveProductDraft,
} from "@/lib/registrationResume";
import { useAuth } from "@/hooks/use-auth";
import { useAutoStartTrial } from "@/hooks/useAutoStartTrial";
import StorePricesDialog from "@/components/dashboard/StorePricesDialog";

export default function ProductSelection() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // EDIT MODE (sidebar "My Products" → /select-products?edit=1): a distributor
  // who already picked their rotation must be able to come back and change it.
  // Without this flag the page's onboarding redirect would bounce them out
  // instantly — which is exactly why the product stage "didn't exist".
  const isEditing = searchParams.get("edit") === "1";
  const { user } = useAuth();
  // TRIAL STARTS HERE-ISH (owner's rule): if the social account was connected
  // first, confirming the rotation is the SECOND half of onboarding — this
  // page starts the 7-day trial the moment it lands, without waiting for the
  // next dashboard visit. No-op when the trial already started or the social
  // is still missing (the pure eligibility check decides).
  useAutoStartTrial();
  const userId = user?._id;
  const { data: products } = useStableQuery(api.products.list);
  const { data: selectedCount } = useStableQuery(api.distributorProducts.selectedCount);
  const selectProducts = useMutation(api.distributorProducts.selectProducts);
  const { data: savedSelection } = useStableQuery(api.distributorProducts.listSelected);
  // THE SHOP THIS ROTATION FEEDS. A premium distributor who edits their
  // rotation needs to see, right here, that the shop their customers open
  // carries these products and nothing else — the link is the whole point of
  // the feature, and it was only reachable from the dashboard overview.
  const { data: myStore } = useStableQuery(api.miniStore.getMyStore);
  const { data: storeAccess } = useStableQuery(api.storeAI.getMyStoreAccess);
  // YOUR OWN PRICES — set right where the products they belong to are chosen.
  const [pricesOpen, setPricesOpen] = useState(false);

  // RESUME RULE: picks made but not yet confirmed live in localStorage, so a
  // person who takes a call mid-picker comes back to the grid exactly as
  // they left it — never re-selecting everything from scratch. The draft is
  // keyed to the signed-in user and cleared the moment the rotation is
  // confirmed (the server row takes over as the source of truth).
  // RESTORED AGAINST THE LIVE CATALOGUE: a pick whose product has since
  // been deleted is dropped, so the restore can never select a phantom.
  const productDraftIds = useMemo(() => {
    const raw = loadProductDraft(userId);
    if (!raw) return null;
    const known = new Set(products?.map((p) => p._id) ?? []);
    const filtered = raw.filter((id) => known.has(id as Id<"products">));
    return filtered.length > 0 ? filtered : null;
  }, [userId, products]);
  const draftSeedConsumedRef = useRef(false);

  const [selected, setSelected] = useState<Set<Id<"products">>>(new Set());
  const [userTouched, setUserTouched] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // WHAT THE PICKER SHOWS — derived, never hydrated from an effect (a
  // setState inside an effect is what the react-hooks/set-state-in-effect
  // rule catches, and it also snapped a "clear everything" back to the old
  // rotation on the next query tick):
  //   • once the distributor touches the grid → their own picks are truth;
  //   • until then, in edit mode → the rotation they already saved;
  //   • first-time visitors → empty until they choose.
  // Selected products are state the client holds while editing, but the
  // SOURCE OF TRUTH is what the server persisted after confirm: a distributor
  // who opens the page again sees exactly what was saved, with their own
  // edits only taking over once they touch the grid.
  const shownIds: Set<Id<"products">> = useMemo(() => {
    if (userTouched) return selected;
    if (isEditing && savedSelection) {
      return new Set(savedSelection.map((d) => d.productId));
    }
    // RESUME RULE: a first-time picker returning after a task-switch sees
    // their restored draft immediately (no saved rotation can coexist with
    // a draft — confirm clears it). The draft is already catalogue-filtered.
    if (!isEditing && productDraftIds) {
      return new Set(productDraftIds as Id<"products">[]);
    }
    return new Set<Id<"products">>();
  }, [userTouched, selected, isEditing, savedSelection, productDraftIds]);

  // MONTH LOCK — server-enforced, mirrored here so the UI is honest about
  // it: once 7+ products are saved the rotation is frozen until the month
  // ends (lockedUntil is stamped at selection time; older rows fall back to
  // their own selection date + 30 days). While locked, the grid is read-only
  // and Save is refused — and the server refuses the write anyway, even if
  // the client tried.
  const lockEndsAt =
    savedSelection && savedSelection.length >= 7
      ? Math.max(
          ...savedSelection.map(
            (row) => row.lockedUntil ?? row.selectedAt + 30 * 24 * 60 * 60 * 1000,
          ),
        )
      : 0;
  // "Now" sampled ONCE at mount (never during render — render stays pure).
  // The window only has to be right for this page session; the server
  // re-checks the lock on every write regardless.
  const [nowMs] = useState(() => Date.now());
  const monthLocked = isEditing && lockEndsAt > nowMs;

  const toggleProduct = useCallback(
    (id: Id<"products">) => {
      setUserTouched(true);
      // RESUME RULE: the FIRST touch after coming back to a restored draft
      // continues from the draft picks (otherwise the pre-touch grid showed
      // a full rotation while the hidden `selected` state was empty — the
      // first tap would then wipe everything but that one product). The ref
      // makes the seed happen exactly once per page-load, so an intentional
      // later "uncheck everything" still behaves normally.
      const seedDraft = productDraftIds && !draftSeedConsumedRef.current;
      if (seedDraft) draftSeedConsumedRef.current = true;
      setSelected((prev) => {
        const base = seedDraft && prev.size === 0
          ? new Set((productDraftIds ?? []) as Id<"products">[])
          : prev;
        const next = new Set(base);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
      setError(null);
    },
    [productDraftIds],
  );

  // Persist the picks exactly as the grid shows them, so a browser kill at
  // any moment leaves a draft that restores to the same view. Edit mode
  // never writes a draft — the saved rotation is the truth there.
  useEffect(() => {
    if (!userId || isEditing) return;
    saveProductDraft(userId, Array.from(shownIds));
    // shownIds is the single truth of what is picked right now.
  }, [userId, isEditing, shownIds]);

  const handleConfirm = useCallback(async () => {
    if (monthLocked) {
      setError("Changes locked — wait for month end. Your rotation cannot be edited until the month ends.");
      return;
    }
    if (shownIds.size < 7) {
      setError("Please select at least 7 products to enable daily rotation.");
      return;
    }
    setIsSubmitting(true);
    try {
      // The server replaces the whole monthly rotation on confirm. There is
      // no client-side escape hatch to send: the month lock belongs to the
      // server — if 7+ products are already saved this month it refuses the
      // write and the saved selection survives untouched (reload included).
      // After a success, the saved row is what the grid and header bind to;
      // the local Set resets so the next render reads the new truth.
      await selectProducts({
        productIds: Array.from(shownIds),
      });
      // The rotation is on the server now — the draft worked and is done.
      clearProductDraft();
      setSelected(new Set());
      setUserTouched(false);
      navigate(isEditing ? "/dashboard" : "/connect-social");
    } catch (err) {
      // Friendly guidance, never raw server text.
      const friendly = describeError(err);
      setError(friendly.title);
      toast.error(friendly.title, { description: friendly.message });
      setIsSubmitting(false);
    }
  }, [shownIds, selectProducts, navigate, isEditing, monthLocked]);

  // Smooth redirect: a FIRST-TIME visitor who already has a rotation goes
  // straight to the next onboarding step. An editor (?edit=1) never does.
  useEffect(() => {
    if (isEditing) return;
    if (selectedCount !== undefined && selectedCount > 0) {
      clearProductDraft();
      navigate("/connect-social", { replace: true });
    }
  }, [isEditing, selectedCount, navigate]);

  if (!products || (isEditing && savedSelection === undefined)) {
    return (
      <div className="min-h-screen gradient-mesh flex items-center justify-center">
        <div className="text-muted-foreground animate-pulse">Loading products...</div>
      </div>
    );
  }

  const categories = [...new Set(products.map((p) => p.category))].sort();

  return (
    <div className="min-h-screen gradient-mesh">
      {/* Header */}
      <div className="sticky top-0 z-50">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4">
          <div className="glass-strong rounded-2xl px-6 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <BrandMark size="md" />
              <span className="text-lg font-bold tracking-tight text-foreground">
                Sumasales <span className="text-gradient">AI</span>
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-muted-foreground">
                {shownIds.size} of {products.length} selected
              </span>
              {isEditing && (
                <Button
                  onClick={() => navigate("/dashboard")}
                  variant="outline"
                  className="rounded-xl bg-white/60 border-white/50 text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </Button>
              )}
              <Button
                onClick={handleConfirm}
                disabled={shownIds.size < 7 || isSubmitting || monthLocked}
                className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/25"
              >
                {isSubmitting ? "Saving..." : monthLocked ? "Changes locked" : isEditing ? "Save Rotation" : "Confirm & Start"}
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 pb-16">
        {/* Intro */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-8"
        >
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-foreground">
            Choose your <span className="text-gradient">products</span>
          </h1>
          <p className="mt-3 text-lg text-muted-foreground max-w-2xl">
            Select the BF Suma products you want to promote. The AI will rotate
            them daily across your social media accounts.{" "}
            <strong className="text-foreground">14 products is ideal</strong> for
            balanced, effective promotion.
          </p>
        </motion.div>

        {/* Info Cards */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="grid sm:grid-cols-3 gap-4 mb-8"
        >
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center gap-2 mb-2">
              <Info className="h-4 w-4 text-blue-500" />
              <span className="text-sm font-bold text-foreground">Minimum 7</span>
            </div>
            <p className="text-xs text-muted-foreground">
              At least 7 products for daily rotation across the week.
            </p>
          </div>
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="h-4 w-4 text-emerald-600" />
              <span className="text-sm font-bold text-foreground">Ideal: 14</span>
            </div>
            <p className="text-xs text-muted-foreground">
              14 products is the sweet spot for effective AI-managed promotion.
            </p>
          </div>
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center gap-2 mb-2">
              <ShoppingBag className="h-4 w-4 text-violet-500" />
              <span className="text-sm font-bold text-foreground">Max: All 35</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Select all products and the AI will track engagement, narrowing to the top 14.
            </p>
          </div>
        </motion.div>

        {/* Error */}
        {error && (
          <div className="mb-6 glass-card rounded-2xl p-4 border border-red-200/50 bg-red-50/50 flex items-center gap-3">
            <AlertCircle className="h-5 w-5 text-red-500 shrink-0" />
            <p className="text-sm text-red-600">{error}</p>
          </div>
        )}

        {/* MONTH LOCK — the saved rotation is frozen until month end */}
        {monthLocked && (
          <div className="mb-6 glass-card rounded-2xl p-4 border border-amber-200/60 bg-amber-50/70 flex items-start gap-3">
            <Lock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-bold text-amber-800">Changes locked — wait for month end</p>
              <p className="text-amber-700 mt-0.5">
                Your rotation is saved and the AI keeps posting it — when we can't change, we
                just continue with the main cycle. It becomes editable again on{" "}
                {new Date(lockEndsAt).toLocaleDateString("en-KE", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
                .
              </p>
            </div>
          </div>
        )}

        {/* YOUR LIVE SHOP — the products chosen here are the products sold */}
        {myStore && storeAccess?.unlocked && (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12 }}
            className="glass-card rounded-2xl p-5 mb-6 border border-emerald-300/60 bg-emerald-500/5"
          >
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
                <ShoppingBag className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-foreground">
                  {isEditing
                    ? "These are the products on your online store"
                    : "Your online store sells what you choose here"}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {`${window.location.origin}/store/${myStore.storeSlug}`}
                </p>
              </div>
              <button
                onClick={() => setPricesOpen(true)}
                className="flex items-center gap-1.5 rounded-xl glass-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-white/60 transition-all"
              >
                <Tag className="h-3.5 w-3.5" />
                Set my prices
              </button>
              <a
                href={`/store/${myStore.storeSlug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 transition-all"
              >
                Open my store
              </a>
            </div>
          </motion.div>
        )}

        {pricesOpen && <StorePricesDialog onClose={() => setPricesOpen(false)} />}

        {/* Selection Progress */}
        <motion.div
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="glass-card rounded-2xl p-5 mb-8"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-bold text-foreground">
              Selection Progress
            </span>
            <span className="text-sm text-muted-foreground">
              {shownIds.size} / {products.length}
            </span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-muted overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-600"
              initial={{ width: 0 }}
              animate={{
                width: `${Math.min((shownIds.size / products.length) * 100, 100)}%`,
              }}
              transition={{ duration: 0.3 }}
            />
          </div>
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs text-muted-foreground">
              {shownIds.size < 7
                ? `Select ${7 - shownIds.size} more to enable rotation`
                : shownIds.size === 14
                  ? "Perfect! 14 is the ideal number"
                  : shownIds.size > 20
                    ? "AI will narrow down to top 14 performers"
                    : `${shownIds.size} products ready for rotation`}
            </span>
            {shownIds.size >= 7 && (
              <span className="text-xs text-emerald-600 font-medium flex items-center gap-1">
                <CheckCircle className="h-3 w-3" /> Ready
              </span>
            )}
          </div>
        </motion.div>

        {/* Product Grid by Category */}
        {categories.map((category, catIdx) => {
          const categoryProducts = products.filter((p) => p.category === category);
          return (
            <motion.div
              key={category}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 + catIdx * 0.05 }}
              className="mb-8"
            >
              <div className="flex items-center gap-3 mb-4">
                <h2 className="text-lg font-bold text-foreground">{category}</h2>
                <span className="text-xs text-muted-foreground">
                  {categoryProducts.filter((p) => shownIds.has(p._id)).length} /{" "}
                  {categoryProducts.length} selected
                </span>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {categoryProducts.map((product) => {
                  const isSelected = shownIds.has(product._id);
                  return (
                    <button
                      key={product._id}
                      onClick={() => toggleProduct(product._id)}
                      disabled={monthLocked}
                      className={`glass-card rounded-2xl p-5 text-left transition-all duration-200 ${
                        monthLocked ? "cursor-not-allowed opacity-80" : "cursor-pointer"
                      } ${
                        isSelected
                          ? "ring-2 ring-emerald-500 bg-emerald-500/5"
                          : "hover:bg-white/70"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <h3 className="text-sm font-bold text-foreground">
                            {product.name}
                          </h3>
                          <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
                            {product.description}
                          </p>
                          <div className="mt-2 flex items-center gap-2">
                            <span className="text-xs font-bold text-emerald-700">
                              {product.price || "Contact"}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {product.benefits.length} benefits
                            </span>
                          </div>
                        </div>
                        <div
                          className={`flex h-6 w-6 items-center justify-center rounded-full border-2 transition-all ${
                            isSelected
                              ? "bg-emerald-500 border-emerald-500 text-white"
                              : "border-muted-foreground/30"
                          }`}
                        >
                          {isSelected && <CheckCircle className="h-4 w-4" />}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          );
        })}

        {/* Bottom CTA */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
          className="glass-strong rounded-3xl p-8 text-center"
        >
          <h3 className="text-xl font-bold text-foreground mb-2">
            {shownIds.size < 7
              ? `Select ${7 - shownIds.size} more products to continue`
              : "Ready to start your AI-powered promotion?"}
          </h3>
          <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
            The AI will post one product daily, rotating through your selection
            with engaging captions and optimized hashtags.
          </p>
          <Button
            onClick={handleConfirm}
            disabled={shownIds.size < 7 || isSubmitting || monthLocked}
            className="rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-xl shadow-emerald-500/25 px-8 py-4 text-base font-semibold"
          >
            {isSubmitting
              ? "Setting up..."
              : monthLocked
                ? "Changes locked — wait for month end"
                : shownIds.size < 7
                  ? `Select ${7 - shownIds.size} more products`
                  : "Confirm Selection & Start"}
            {!isSubmitting && shownIds.size >= 7 && (
              <ArrowRight className="h-5 w-5 ml-2" />
            )}
          </Button>
        </motion.div>
      </div>
    </div>
  );
}
