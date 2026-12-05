import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Bell } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useState } from "react";

export function NotificationBell() {
  const leadStats = useQuery(api.leads.getStats);
  const recentPosts = useQuery(api.posts.recentActivity, { limit: 5 });
  const [showDropdown, setShowDropdown] = useState(false);

  const todayPosts = recentPosts?.filter((p) => {
    if (!p.createdAt) return false;
    const today = new Date();
    const postDate = new Date(p.createdAt);
    return (
      postDate.getDate() === today.getDate() &&
      postDate.getMonth() === today.getMonth() &&
      postDate.getFullYear() === today.getFullYear()
    );
  }).length ?? 0;

  const todayLeads = leadStats?.newLeads ?? 0;
  const totalNew = todayPosts + todayLeads;

  return (
    <div className="relative">
      <button
        onClick={() => setShowDropdown(!showDropdown)}
        className="relative p-2 rounded-xl hover:bg-white/40 transition-colors"
      >
        <Bell className="h-5 w-5 text-foreground" />
        {totalNew > 0 && (
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white"
          >
            {totalNew > 9 ? "9+" : totalNew}
          </motion.span>
        )}
      </button>

      <AnimatePresence>
        {showDropdown && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setShowDropdown(false)} />
            <motion.div
              initial={{ opacity: 0, y: -5, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -5, scale: 0.95 }}
              className="absolute right-0 top-12 z-50 w-72 glass-strong rounded-2xl border border-white/30 p-4 shadow-xl"
            >
              <p className="text-sm font-bold text-foreground mb-3">Today&apos;s Activity</p>
              <div className="space-y-2">
                {todayPosts > 0 && (
                  <div className="flex items-center gap-3 glass-card rounded-xl p-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 text-sm">
                      📝
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">{todayPosts} post{todayPosts !== 1 ? "s" : ""} published</p>
                      <p className="text-[10px] text-muted-foreground">AI-generated content went live</p>
                    </div>
                  </div>
                )}
                {todayLeads > 0 && (
                  <div className="flex items-center gap-3 glass-card rounded-xl p-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 text-sm">
                      👥
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">{todayLeads} new lead{todayLeads !== 1 ? "s" : ""}</p>
                      <p className="text-[10px] text-muted-foreground">Customers showing interest</p>
                    </div>
                  </div>
                )}
                {totalNew === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    No new activity today yet. Posts and leads appear here automatically.
                  </p>
                )}
              </div>
              {recentPosts && recentPosts.length > 0 && (
                <div className="mt-3 pt-3 border-t border-white/20">
                  <p className="text-xs font-bold text-muted-foreground mb-2">Recent Posts</p>
                  <div className="space-y-1.5">
                    {recentPosts.slice(0, 3).map((post) => (
                      <div key={post.id} className="flex items-center gap-2 text-xs">
                        <span className={`h-1.5 w-1.5 rounded-full ${post.status === "published" ? "bg-emerald-500" : "bg-amber-500"}`} />
                        <span className="text-foreground truncate flex-1">{post.caption}</span>
                        <span className="text-muted-foreground capitalize text-[10px]">{post.platform}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
