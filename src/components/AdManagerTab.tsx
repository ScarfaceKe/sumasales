import { useState } from "react";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { pickAdHashtags, type AdPlatform } from "../convex/adHashtags";
import { AD_LOCATION_GROUPS } from "../lib/kenyaTowns";
import { useNavigate } from "react-router";
import { describeError } from "@/lib/friendlyErrors";
import { motion } from "framer-motion";
import { Target, Users, CheckCircle, MousePointerClick, Loader2, Zap, ExternalLink, Check, MessageCircle, AlertCircle } from "lucide-react";

export function AdManagerTab() {
  const campaigns = useQuery(api.adManager.getCampaigns);
  const stats = useQuery(api.adManager.getCampaignStats);
  const createCampaign = useMutation(api.adManager.createCampaign);
  const createAdOnPlatform = useAction(api.adManager.createAdOnPlatform);
  const connectionStatus = useQuery(api.socialConnections.getConnectionStatus);
  // Real catalog, not a hardcoded list — products added/removed in the
  // Product Catalog tab must appear (or disappear) here automatically.
  const products = useQuery(api.products.list);
  // The location the distributor saved at registration — the one-tap
  // default for hyper-local ad targeting.
  const myProfile = useQuery(api.profiles.getMyProfile);
  const navigate = useNavigate();

  const [step, setStep] = useState<0 | 1 | 2 | 3 | 4 | 5 | 6>(0);
  const [productName, setProductName] = useState("");
  const [productId, setProductId] = useState<Id<"products"> | null>(null);
  const [platform, setPlatform] = useState<"facebook" | "instagram" | "tiktok">("facebook");
  const [budget, setBudget] = useState(1000);
  const [location, setLocation] = useState("Nairobi");
  // Hyper-local targeting: "my location" (from the profile) vs a typed
  // precise place, and how far around it the ad should reach.
  const [useProfileLocation, setUseProfileLocation] = useState(true);
  const [radiusKm, setRadiusKm] = useState(10);
  const [generating, setGenerating] = useState(false);
  const [creatingAd, setCreatingAd] = useState(false);
  const [generated, setGenerated] = useState<null | { captions: string[]; hashtags: string[]; urgency: string }>(null);
  const [selectedCaption, setSelectedCaption] = useState(0);
  const [adResult, setAdResult] = useState<null | { success: boolean; message?: string; redirectUrl: string; campaignId?: string; needsConnection?: boolean }>(null);
  const [adError, setAdError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const isPlatformConnected = connectionStatus?.[platform] || false;

  // The registered location (profiles.city) is the one-tap default; a typed
  // place wins when the distributor wants a different precise spot.
  const profileLocation = myProfile?.city
    ? `${myProfile.city}${myProfile.country ? `, ${myProfile.country}` : ""}`
    : "";
  const usingProfile = useProfileLocation && !!profileLocation;
  const effectiveLocation = usingProfile ? profileLocation : location.trim();
  // While the profile is still loading, "my location" is not known yet —
  // disable Build rather than let a stale default city through.
  const locationReady =
    myProfile === undefined ? false : usingProfile || location.trim().length > 1;

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const isTiktok = platform === "tiktok";
      // Captions weave in Swahili — Kenyan buyers respond to their language.
      const captions = isTiktok ? [
        `${productName} is FIRE right now 🔥 Join thousands seeing real results. Link in bio to order!`,
        `POV: You started using ${productName} and your body thanks you 💪 Afya bora kila siku — DM us to order!`,
        `${productName} hits different when you're consistent. Try it today! WhatsApp: [link]`,
      ] : [
        `🌟 Discover ${productName} — trusted by thousands across Africa! Our customers are seeing real results with consistent use. Ready to start your wellness journey? Chat with us on WhatsApp to order today!`,
        `💪 ${productName} is here to support your health goals! Afya ni utajiri — whether it's joint support, immunity boost, or overall wellness, BF Suma has you covered. Order now and feel the difference!`,
        `✨ Don't just take our word for it — ${productName} is changing lives! Join our community of wellness champions. WhatsApp us now to get started!`,
      ];

      // Same engine the server enforces: fresh daily rotation + Swahili mix,
      // always inside the platform's hard limit. What you review here is
      // exactly what lands on the platform.
      const hashtags = pickAdHashtags(productName, platform as AdPlatform);

      const urgencyStyles = ["limited_stock", "time_sensitive", "social_proof", "seasonal"];
      const urgency = urgencyStyles[Math.floor(Math.random() * urgencyStyles.length)];

      setGenerated({ captions, hashtags, urgency });
      setStep(4);
    } catch (e) {
      console.error(e);
    }
    setGenerating(false);
  };

  const handlePayForAd = async () => {
    if (!generated) return;
    setCreatingAd(true);
    setAdError(null);

    try {
      const result = await createAdOnPlatform({
        productName,
        productId: productId ?? undefined,
        platform,
        caption: generated.captions[selectedCaption],
        hashtags: generated.hashtags,
        budget,
        currency: "KES",
        location: effectiveLocation,
        useProfileLocation: usingProfile,
        radiusKm,
      });

      setAdResult(result);

      if (result.success) {
        // Save campaign to dashboard
        try {
          await createCampaign({
            productName,
            platform,
            campaignType: "launch",
            budget,
            currency: "KES",
            targetRegion: `${effectiveLocation.toLowerCase()} · ${radiusKm} km`,
            targetInterest: "general",
            targetIntent: "interested",
            captions: generated.captions,
            hashtags: generated.hashtags,
            imageSuggestions: [],
            urgencyStyle: generated.urgency,
          });
        } catch {
          // Non-critical
        }

        // Open the platform with the pre-filled ad
        window.open(result.redirectUrl, "_blank");
        setStep(6);
      } else if (result.needsConnection) {
        setAdError(result.message);
      } else {
        // Fallback — open platform anyway
        window.open(result.redirectUrl, "_blank");
        setStep(5);
      }
    } catch (e: unknown) {
      const raw = describeError(e).message || "Something went wrong. Please try again.";
      // A dropped mobile connection mid-action surfaces as a raw Convex
      // string — never show that to a distributor. Reassure: their ad
      // content is safe and the button is retryable.
      setAdError(
        raw.includes("Connection lost while action was in flight")
          ? `Your internet connection dropped while we were opening ${platform}. Your ad content is safe — check for a ${platform} tab, or tap the button again to retry.`
          : raw,
      );
    }

    setCreatingAd(false);
  };

  const reset = () => {
    setStep(0);
    setProductName("");
    setProductId(null);
    setPlatform("facebook");
    setBudget(1000);
    setLocation("Nairobi");
    setUseProfileLocation(true);
    setRadiusKm(10);
    setGenerated(null);
    setSelectedCaption(0);
    setAdResult(null);
    setAdError(null);
  };

  const coaching = {
    home: "No experience needed! In just 4 simple steps, you'll have a professional ad built from proven templates. Ready?",
    step1: "Pick the product you want to promote from your catalog — the ad copy adapts to it.",
    step2: "Choose where you want to show your ad. Facebook and Instagram work great for lifestyle posts. TikTok is perfect for short, catchy videos.",
    step3: "Enter how much you want to spend. Don't worry — you control the budget completely. Even KES 500 can reach thousands of people!",
    step4: "Almost done! Your ad is ready. Pick the caption you like, then click the button below to launch it.",
    creating: "Putting your ad together... This takes a few seconds.",
    success: "Your ad has been created on the platform and is ready! Just review it and click Publish. You're all set!",
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Ad Manager</h2>
          <p className="text-sm text-muted-foreground mt-1">Boost your products across social media</p>
        </div>
      </div>

      {/* Connection Warning */}
      {step === 4 && !isPlatformConnected && (
        <div className="glass-card rounded-2xl p-4 bg-amber-500/10 border border-amber-300/30">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-amber-800">Connect your {platform} account first</p>
              <p className="text-xs text-amber-700 mt-1">
                You need to connect your {platform} account before creating ads — it takes about a minute.
              </p>
              <button
                onClick={() => navigate("/setup-profile")}
                className="mt-2 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-300/40 text-xs font-medium text-amber-800 hover:bg-amber-500/30 transition-colors cursor-pointer"
              >
                Connect {platform} →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Coaching Banner */}
      {(step === 0 || step === 1 || step === 2 || step === 3 || step === 4 || step === 5) && (
        <motion.div
          key={step}
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-card rounded-2xl p-4 flex items-start gap-3 bg-gradient-to-r from-emerald-500/5 to-teal-500/5 border border-emerald-300/20"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/10 shrink-0 mt-0.5">
            <MessageCircle className="h-4 w-4 text-emerald-600" />
          </div>
          <div>
            <p className="text-xs font-medium text-emerald-700 mb-0.5">AI Coach</p>
            <p className="text-sm text-foreground">
              {step === 0 && coaching.home}
              {step === 1 && coaching.step1}
              {step === 2 && coaching.step2}
              {step === 3 && coaching.step3}
              {step === 4 && (creatingAd ? coaching.creating : coaching.step4)}
              {step === 5 && coaching.success}
            </p>
          </div>
        </motion.div>
      )}

      {/* Step Progress Indicator */}
      {step >= 1 && step <= 4 && (
        <div className="flex items-center gap-2 justify-center">
          {[1, 2, 3, 4].map((s) => (
            <div key={s} className="flex items-center gap-2">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition-all ${step >= s ? "bg-emerald-500 text-white" : "bg-white/30 text-muted-foreground"}`}>
                {step > s ? <Check className="h-4 w-4" /> : s}
              </div>
              {s < 4 && <div className={`w-8 h-0.5 ${step > s ? "bg-emerald-500" : "bg-white/30"}`} />}
            </div>
          ))}
        </div>
      )}

      {/* Step 0: Home */}
      {step === 0 && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="glass-card rounded-2xl p-8 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 mx-auto mb-4 shadow-lg shadow-emerald-500/20">
            <Zap className="h-8 w-8 text-white" />
          </div>
          <h3 className="text-xl font-bold text-foreground mb-2">Ready to boost a product?</h3>
          <p className="text-sm text-muted-foreground mb-2 max-w-md mx-auto">
            Your ad is built in seconds from proven templates, then you pay directly on Facebook or TikTok.
          </p>
          <p className="text-xs text-emerald-600 font-medium mb-5">Takes less than 2 minutes ⏱️ · Your WhatsApp link is baked into every ad</p>

          {/* How it works — plain language, three steps, no jargon */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl mx-auto mb-7 text-left">
            {[
              { n: 1, title: "Pick your product", text: "Choose what to promote from your catalog." },
              { n: 2, title: "We build the ad", text: "Captions, hashtags and targeting — done for you." },
              { n: 3, title: "You publish & pay", text: "Open the platform, review, and pay there directly." },
            ].map((s) => (
              <div key={s.n} className="glass-card rounded-xl p-4">
                <div className="flex items-center gap-2 mb-1">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white text-xs font-bold">{s.n}</span>
                  <p className="text-sm font-bold text-foreground">{s.title}</p>
                </div>
                <p className="text-xs text-muted-foreground">{s.text}</p>
              </div>
            ))}
          </div>
          <button
            onClick={() => setStep(1)}
            className="px-8 py-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-lg hover:shadow-xl hover:shadow-emerald-500/25 transition-all hover:scale-105"
          >
            ⚡ Boost Product
          </button>
        </motion.div>
      )}

      {/* Step 1: Product */}
      {step === 1 && (
        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="glass-card rounded-2xl p-6">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white text-sm font-bold">1</span>
            <h3 className="text-lg font-bold text-foreground">Pick your product</h3>
          </div>
          <p className="text-sm text-muted-foreground mb-4 ml-10">Tap the product you want to promote — the ad copy adapts to it.</p>
          {products === undefined ? (
            <div className="glass-card rounded-xl p-8 text-center"><Loader2 className="h-6 w-6 animate-spin mx-auto text-emerald-600" /></div>
          ) : products.length === 0 ? (
            <div className="glass-card rounded-xl p-6 text-center">
              <p className="text-sm font-medium text-amber-800">No products in your catalog yet</p>
              <p className="text-xs text-muted-foreground mt-1">Add your products in the Catalog tab first — then come back to boost them.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {products.map((p) => (
                <button key={p._id} onClick={() => { setProductName(p.name); setProductId(p._id); setStep(2); }} className="p-3 rounded-xl border-2 border-white/20 hover:border-emerald-300 transition-all text-left hover:scale-105 group">
                  <p className="text-sm font-medium text-foreground truncate group-hover:text-emerald-700">{p.name}</p>
                </button>
              ))}
            </div>
          )}
          <button onClick={() => setStep(0)} className="mt-4 text-sm text-muted-foreground hover:text-foreground">← Back</button>
        </motion.div>
      )}

      {/* Step 2: Platform */}
      {step === 2 && (
        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="glass-card rounded-2xl p-6">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white text-sm font-bold">2</span>
            <h3 className="text-lg font-bold text-foreground">Choose your platform</h3>
          </div>
          <p className="text-sm text-muted-foreground mb-4 ml-10">
            Boosting <span className="font-medium text-foreground">{productName}</span>. Pick where your customers spend time most.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { id: "facebook" as const, name: "Facebook", tip: "Great for reaching families and older audiences", color: "from-blue-500 to-blue-600" },
              { id: "instagram" as const, name: "Instagram", tip: "Perfect for visual content and younger audiences", color: "from-pink-500 to-purple-600" },
              { id: "tiktok" as const, name: "TikTok", tip: "Best for viral reach and Gen Z audiences", color: "from-gray-800 to-gray-900" },
            ].map((p) => {
              const connected = connectionStatus?.[p.id] || false;
              return (
                <button key={p.id} onClick={() => { setPlatform(p.id); setStep(3); }} className="p-4 rounded-xl border-2 border-white/20 hover:border-emerald-300 transition-all text-center hover:scale-105">
                  <div className={`w-12 h-12 rounded-xl bg-gradient-to-br ${p.color} flex items-center justify-center mx-auto mb-2`}>
                    <span className="text-white font-bold text-lg">{p.name[0]}</span>
                  </div>
                  <p className="text-sm font-bold text-foreground">{p.name}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">{p.tip}</p>
                  {connected && <p className="text-[10px] text-emerald-600 mt-1 font-medium">✓ Connected</p>}
                  {!connected && <p className="text-[10px] text-amber-600 mt-1">Not connected</p>}
                </button>
              );
            })}
          </div>
          <button onClick={() => setStep(1)} className="mt-4 text-sm text-muted-foreground hover:text-foreground">← Back</button>
        </motion.div>
      )}

      {/* Step 3: Budget & Location */}
      {step === 3 && (
        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="glass-card rounded-2xl p-6">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white text-sm font-bold">3</span>
            <h3 className="text-lg font-bold text-foreground">Set your budget & location</h3>
          </div>
          <p className="text-sm text-muted-foreground mb-4 ml-10">
            Boosting <span className="font-medium text-foreground">{productName}</span> on <span className="font-medium text-foreground capitalize">{platform}</span>. You control everything — the smallest budget is KES 500.
          </p>
          <div className="grid grid-cols-2 gap-4 mb-6">
            <div>
              <label className="text-xs font-medium text-foreground mb-1 block">Ad Budget (KES)</label>
              <input type="number" value={budget} onChange={(e) => setBudget(parseInt(e.target.value) || 0)} min={500} className="w-full glass-input rounded-xl px-4 py-3 text-lg font-bold" />
              {/* One-tap amounts: typing numbers is the hardest part for
                  non-techy users — give them honest presets instead. */}
              <div className="flex flex-wrap gap-2 mt-2">
                {[500, 1000, 2000, 5000].map((amount) => (
                  <button
                    key={amount}
                    type="button"
                    onClick={() => setBudget(amount)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      budget === amount
                        ? "bg-emerald-500 text-white"
                        : "bg-white/60 text-foreground hover:bg-emerald-500/10"
                    }`}
                  >
                    KES {amount.toLocaleString()}
                  </button>
                ))}
              </div>
              <p className="text-xs text-emerald-600 mt-2">💡 Minimum KES 500 — that can reach 1,000+ people in your area</p>
            </div>
            <div>
              <label className="text-xs font-medium text-foreground mb-1 block">Where should your ad show?</label>
              {myProfile === undefined ? (
                <div className="glass-input rounded-xl px-4 py-3 text-sm text-muted-foreground flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading your location…
                </div>
              ) : (
                <>
                  {profileLocation && (
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      <button
                        type="button"
                        onClick={() => setUseProfileLocation(true)}
                        className={`px-3 py-2.5 rounded-xl text-xs font-bold border-2 transition-all cursor-pointer ${
                          useProfileLocation
                            ? "border-emerald-500 bg-emerald-500/10 text-emerald-700"
                            : "border-white/30 text-muted-foreground hover:border-emerald-300"
                        }`}
                      >
                        📍 My location: {myProfile?.city}
                      </button>
                      <button
                        type="button"
                        onClick={() => setUseProfileLocation(false)}
                        className={`px-3 py-2.5 rounded-xl text-xs font-bold border-2 transition-all cursor-pointer ${
                          !useProfileLocation
                            ? "border-emerald-500 bg-emerald-500/10 text-emerald-700"
                            : "border-white/30 text-muted-foreground hover:border-emerald-300"
                        }`}
                      >
                        🗺️ Choose a town
                      </button>
                    </div>
                  )}
                  {usingProfile ? (
                    <div className="rounded-xl bg-emerald-500/5 border border-emerald-300/20 px-4 py-3 text-sm font-bold text-foreground">📍 {profileLocation}</div>
                  ) : (
                    // NO TYPING (owner's rule): a dropdown of every major
                    // Kenyan town — all county HQs plus the big commercial
                    // towns. One tap picks a real, geocodable place.
                    <select
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      className="w-full glass-input rounded-xl px-4 py-3 text-lg font-bold"
                    >
                      {AD_LOCATION_GROUPS.map((group) => (
                        <optgroup key={group.label} label={group.label}>
                          {group.towns.map((town) => (
                            <option key={town} value={town}>
                              {town}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  )}
                  {/* Hyper-local reach: a small radius around the exact spot,
                      so customers come from the neighbourhood — never a
                      far-off city the distributor cannot serve. */}
                  <div className="mt-2">
                    <label className="text-xs font-medium text-foreground mb-1 block">How far should the ad reach?</label>
                    <div className="flex gap-2">
                      {[5, 10, 20].map((km) => (
                        <button
                          key={km}
                          type="button"
                          onClick={() => setRadiusKm(km)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                            radiusKm === km
                              ? "bg-emerald-500 text-white"
                              : "bg-white/60 text-foreground hover:bg-emerald-500/10"
                          }`}
                        >
                          {km} km
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-emerald-600 mt-1">
                    🎯 Your ad shows within {radiusKm} km of {usingProfile ? myProfile?.city : location.trim() || "your spot"} — customers come from your area, not far-off cities.
                  </p>
                </>
              )}
            </div>
          </div>
          <button onClick={handleGenerate} disabled={generating || budget < 500 || !locationReady} className="w-full py-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-lg hover:shadow-xl hover:shadow-emerald-500/25 transition-all disabled:opacity-50">
            {generating ? (
              <span className="flex items-center justify-center gap-2"><Loader2 className="h-5 w-5 animate-spin" /> Building your ad...</span>
            ) : (
              "⚡ Build My Ad"
            )}
          </button>
          <button onClick={() => setStep(2)} className="mt-3 text-sm text-muted-foreground hover:text-foreground w-full text-center">← Back</button>
        </motion.div>
      )}

      {/* Step 4: Ad Generated — Review & Pay */}
      {step === 4 && generated && (
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="space-y-4">
          <div className="glass-card rounded-2xl p-6 text-center bg-gradient-to-br from-emerald-500/5 to-teal-500/5 border border-emerald-300/30">
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 200, damping: 15, delay: 0.1 }}
              className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 mx-auto mb-3 shadow-lg shadow-emerald-500/30"
            >
              <Check className="h-7 w-7 text-white" />
            </motion.div>
            <h3 className="text-xl font-bold text-foreground mb-1">Ad created! 🎉</h3>
            <p className="text-sm text-muted-foreground">
              Your ad for <span className="font-medium text-foreground">{productName}</span> on <span className="font-medium text-foreground capitalize">{platform}</span> is ready to review
            </p>
          </div>

          {/* Ad Preview */}
          <div className="glass-card rounded-2xl p-5">
            <h4 className="text-sm font-bold text-foreground mb-1">📝 Your Ad Content</h4>
            <p className="text-xs text-muted-foreground mb-3">Pick the caption you like best. It's optimized for {platform}.</p>

            <div className="space-y-2 mb-3">
              {generated.captions.map((c: string, i: number) => (
                <button
                  key={i}
                  onClick={() => setSelectedCaption(i)}
                  className={`w-full text-left glass-card rounded-xl p-4 transition-all text-[15px] leading-relaxed ${selectedCaption === i ? "ring-2 ring-emerald-500 bg-emerald-500/10" : "hover:bg-white/60"}`}
                >
                  {selectedCaption === i && <span className="block text-xs font-bold text-emerald-700 mb-1">✓ This one will be used</span>}
                  {c}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1">
              {generated.hashtags.map((h: string, i: number) => (
                <span key={i} className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700">{h}</span>
              ))}
            </div>

            {/* Reassurance: what happens on publish — plain language. */}
            <div className="mt-4 rounded-xl bg-emerald-500/5 border border-emerald-300/20 p-3">
              <p className="text-xs text-emerald-800">
                ✅ Every version carries <span className="font-bold">your WhatsApp link</span> — anyone who clicks lands in your chat, ready to buy. Your ad opens on {platform} with the text already filled in — you just review it and press publish. You never pay us: you pay {platform} directly on their site.
              </p>
            </div>
          </div>

          {/* Error display */}
          {adError && (
            <div className="glass-card rounded-2xl p-4 bg-amber-500/10 border border-amber-300/30">
              <div className="flex items-start gap-3">
                <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-amber-800">{adError}</p>
                </div>
              </div>
            </div>
          )}

          {/* THE BIG BUTTON — hands the finished ad to the platform. */}
          <motion.button
            onClick={handlePayForAd}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            disabled={creatingAd || !isPlatformConnected}
            className="w-full py-5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-xl hover:shadow-2xl hover:shadow-emerald-500/30 transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50"
          >
            {creatingAd ? (
              <span className="flex items-center justify-center gap-3">
                <Loader2 className="h-6 w-6 animate-spin" />
                Creating your ad on {platform}...
              </span>
            ) : (
              <span className="flex items-center justify-center gap-3">
                🚀 Put My Ad on {platform} — pay there
                <ExternalLink className="h-6 w-6" />
              </span>
            )}
          </motion.button>

          <p className="text-xs text-muted-foreground text-center">
            {isPlatformConnected
              ? `Click to open ${platform} with your ad already loaded. You pay ${platform} there directly — never us.`
              : `Connect your ${platform} account first — use the button above.`
            }
          </p>

          <button onClick={() => setStep(3)} className="text-sm text-muted-foreground hover:text-foreground w-full text-center">← Back</button>
        </motion.div>
      )}

      {/* Step 5: Platform opened (fallback — manual setup needed) */}
      {step === 5 && (
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="glass-card rounded-2xl p-8 text-center">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 200, damping: 15 }}
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 mx-auto mb-4 shadow-lg shadow-emerald-500/30"
          >
            <CheckCircle className="h-8 w-8 text-white" />
          </motion.div>
          <h3 className="text-xl font-bold text-foreground mb-2">Almost there! 🎉</h3>
          <p className="text-sm text-muted-foreground mb-4">
            <span className="font-medium text-foreground capitalize">{platform}</span> is now open in a new tab. Your ad content is ready — just paste it and click <span className="font-medium text-foreground">Publish</span>.
          </p>

          <div className="glass-card rounded-xl p-4 text-left mb-4">
            <h4 className="text-sm font-bold text-foreground mb-2">📋 What to do next:</h4>
            <ol className="text-sm text-muted-foreground space-y-2 list-decimal list-inside">
              <li><span className="text-foreground font-medium">Create a new campaign</span> on {platform}</li>
              <li><span className="text-foreground font-medium">Set your budget</span> to <strong className="text-emerald-600">KES {budget.toLocaleString()}</strong></li>
              <li><span className="text-foreground font-medium">Target</span> <strong className="text-emerald-600">{location}</strong></li>
              <li><span className="text-foreground font-medium">Paste your ad text</span> — copy it below with one tap</li>
              <li><span className="text-foreground font-medium">Press "Publish"</span> — your ad goes live! 🚀</li>
            </ol>
          </div>

          {/* One-tap copy: the fallback path still hands over the finished
              ad — the distributor never retypes anything. */}
          <div className="glass-card rounded-xl p-4 text-left mb-4">
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-sm font-bold text-foreground">📝 Your finished ad — tap to copy</h4>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    `${generated?.captions[selectedCaption] ?? ""}\n\n${generated?.hashtags.join(" ") ?? ""}`,
                  );
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-300/30 text-xs font-bold text-emerald-700 hover:bg-emerald-500/20 transition-colors cursor-pointer"
              >
                {copied ? "✓ Copied!" : "Copy ad text"}
              </button>
            </div>
            <p className="text-sm text-muted-foreground whitespace-pre-wrap">{generated?.captions[selectedCaption]}</p>
            <p className="text-xs text-emerald-700 mt-2">{generated?.hashtags.join(" ")}</p>
          </div>

          {/* Explicit link: window.open after an await can be popup-blocked,
              so there is always a clickable fallback right here. */}
          <a
            href={adResult?.redirectUrl ?? "https://business.facebook.com/adsmanager/"}
            target="_blank"
            rel="noreferrer"
            className="block w-full text-center py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold hover:shadow-lg transition-all"
          >
            Open {platform === "tiktok" ? "TikTok Ads Manager" : "Meta Ads Manager"} →
          </a>

          <div className="flex gap-3">
            <button onClick={reset} className="flex-1 py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold hover:shadow-lg transition-all">
              ⚡ Boost Another
            </button>
          </div>
        </motion.div>
      )}

      {/* Step 6: Ad created programmatically — pre-filled on platform */}
      {step === 6 && adResult?.success && (
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="glass-card rounded-2xl p-8 text-center">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 200, damping: 15 }}
            className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 mx-auto mb-4 shadow-lg shadow-emerald-500/30"
          >
            <CheckCircle className="h-8 w-8 text-white" />
          </motion.div>
          <h3 className="text-xl font-bold text-foreground mb-2">Your ad is created! 🎉</h3>
          <p className="text-sm text-muted-foreground mb-1">
            Your ad for <span className="font-medium text-foreground">{productName}</span> has been created on <span className="font-medium text-foreground capitalize">{platform}</span>.
          </p>
          <p className="text-sm text-muted-foreground mb-4">
            {adResult.message}
          </p>
          <div className="glass-card rounded-xl p-4 text-left mb-4 bg-emerald-500/5 border border-emerald-300/20">
            <p className="text-sm text-emerald-800 font-medium">
              ✅ Your ad has been created on {platform} and is paused. Open it in the new tab and click <strong>Publish</strong> to make it live!
            </p>
            {adResult.campaignId && (
              <p className="text-xs text-muted-foreground mt-2">Campaign ID: {adResult.campaignId}</p>
            )}
          </div>
          {/* Popup-blocker-safe: an explicit link even if window.open was blocked. */}
          <a
            href={adResult?.redirectUrl ?? "https://business.facebook.com/adsmanager/"}
            target="_blank"
            rel="noreferrer"
            className="block w-full text-center py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold hover:shadow-lg transition-all mb-3"
          >
            Open {platform === "tiktok" ? "TikTok Ads Manager" : "Meta Ads Manager"} and publish →
          </a>
          <button onClick={reset} className="w-full py-3 rounded-xl bg-white/60 text-foreground font-bold hover:bg-white/80 transition-all">
            ⚡ Boost Another Product
          </button>
        </motion.div>
      )}

      {/* Stats */}
      {step === 0 && stats && stats.total > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: "Campaigns", value: stats.total, icon: Target },
            { label: "WA Taps", value: stats.totalClicks, icon: MousePointerClick },
            { label: "Leads", value: stats.totalLeads, icon: Users },
            { label: "Conversions", value: stats.totalConversions, icon: CheckCircle },
          ].map((s, i) => (
            <div key={i} className="glass-card rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2"><s.icon className="h-4 w-4 text-emerald-600" /><span className="text-xs font-medium text-muted-foreground">{s.label}</span></div>
              <p className="text-2xl font-bold text-foreground">{s.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Recent Campaigns */}
      {step === 0 && campaigns && campaigns.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-foreground">Recent Campaigns</h3>
          {campaigns.slice(0, 5).map((c) => (
            <div key={c._id} className="glass-card rounded-xl p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/10 to-teal-500/10 flex items-center justify-center">
                  <Target className="h-5 w-5 text-emerald-600" />
                </div>
                <div>
                  <p className="text-sm font-bold text-foreground">{c.productName}</p>
                  <p className="text-xs text-muted-foreground capitalize">{c.platform} · KES {c.budget.toLocaleString()}</p>
                </div>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${c.status === "launched" ? "bg-emerald-500/10 text-emerald-700" : c.status === "completed" ? "bg-blue-500/10 text-blue-700" : "bg-amber-500/10 text-amber-700"}`}>
                {c.status}
              </span>
            </div>
          ))}
        </div>
      )}
    </motion.div>
  );
}
