import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { describeError } from "@/lib/friendlyErrors";
import { Activity, CheckCircle, Pill, TrendingDown, Loader2, Clock, Plus, X, Phone, Calendar } from "lucide-react";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="flex items-center justify-between">
        <div className="h-8 bg-white/20 rounded-xl w-1/3" />
        <div className="h-10 bg-white/20 rounded-xl w-32" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="glass-card rounded-xl p-4 h-20" />
        ))}
      </div>
      <div className="glass-card rounded-xl p-8 h-32" />
    </div>
  );
}

function ManualEntryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const addManualEntry = useMutation(api.dosageCompliance.addManualEntry);
  const products = useQuery(api.products.list);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Form state
  const [customerName, setCustomerName] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [courseStartDate, setCourseStartDate] = useState(() => {
    const today = new Date();
    return today.toISOString().split("T")[0];
  });
  const [courseDurationDays, setCourseDurationDays] = useState("30");
  const [totalCycles, setTotalCycles] = useState("3");

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);

    try {
      const startDate = new Date(courseStartDate).getTime();
      const durationDays = parseInt(courseDurationDays);
      const cycles = parseInt(totalCycles);
      
      // Calculate next restock date based on course duration
      const nextRestockDate = startDate + (durationDays * 24 * 60 * 60 * 1000);

      await addManualEntry({
        customerName,
        whatsappNumber,
        productName: products?.find(p => p._id === selectedProductId)?.name || "General Supplement",
        courseStartDate: startDate,
        courseDurationDays: durationDays,
        nextRestockDate,
        totalCycles: cycles,
      });

      setSaved(true);
      setTimeout(() => {
        setSaved(false);
        onClose();
        // Reset form
        setCustomerName("");
        setWhatsappNumber("");
        setSelectedProductId("");
        setCourseStartDate(new Date().toISOString().split("T")[0]);
        setCourseDurationDays("30");
        setTotalCycles("3");
      }, 1200);
    } catch (err) {
      setError(describeError(err).message || "We could not save that entry — please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        onClick={(e) => e.stopPropagation()}
        className="glass-strong rounded-2xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-foreground">Add Dosage Tracking</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/40 transition-colors">
            <X className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>
        
        <p className="text-sm text-muted-foreground mb-4">
          Manually add a customer to track their supplement dosage. The AI will send WhatsApp reminders based on the schedule you set.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Customer Name */}
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1 block">Customer Name</label>
            <div className="relative">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g., John Mwangi"
                className="w-full glass-input rounded-xl h-11 px-4"
                required
              />
            </div>
          </div>

          {/* WhatsApp Number */}
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1 block">WhatsApp Number</label>
            <div className="relative">
              <Phone className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <input
                type="tel"
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="+254712345678"
                className="w-full glass-input rounded-xl h-11 pl-10"
                required
              />
            </div>
          </div>

          {/* Product Selection */}
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1 block">Supplement/Product</label>
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="w-full glass-input rounded-xl h-11 px-4"
              required
            >
              <option value="">Select a product</option>
              {products?.map((product) => (
                <option key={product._id} value={product._id}>
                  {product.name}
                </option>
              ))}
            </select>
          </div>

          {/* Course Start Date */}
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1 block">Course Start Date</label>
            <div className="relative">
              <Calendar className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <input
                type="date"
                value={courseStartDate}
                onChange={(e) => setCourseStartDate(e.target.value)}
                className="w-full glass-input rounded-xl h-11 pl-10"
                required
              />
            </div>
          </div>

          {/* Course Duration */}
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1 block">Course Duration (days)</label>
            <select
              value={courseDurationDays}
              onChange={(e) => setCourseDurationDays(e.target.value)}
              className="w-full glass-input rounded-xl h-11 px-4"
            >
              <option value="14">14 days (2 weeks)</option>
              <option value="30">30 days (1 month)</option>
              <option value="60">60 days (2 months)</option>
              <option value="90">90 days (3 months)</option>
              <option value="120">120 days (4 months)</option>
              <option value="180">180 days (6 months)</option>
            </select>
          </div>

          {/* Total Cycles */}
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1 block">Total Cycles (restocks)</label>
            <select
              value={totalCycles}
              onChange={(e) => setTotalCycles(e.target.value)}
              className="w-full glass-input rounded-xl h-11 px-4"
            >
              <option value="1">1 cycle</option>
              <option value="2">2 cycles</option>
              <option value="3">3 cycles</option>
              <option value="4">4 cycles</option>
              <option value="6">6 cycles</option>
            </select>
          </div>

          {error && (
            <p className="text-sm text-red-500 bg-red-50 rounded-xl px-4 py-2">
              {error}
            </p>
          )}

          <div className="flex gap-2 justify-end pt-2">
            <Button onClick={onClose} type="button" variant="outline" className="rounded-xl">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSaving || !customerName || !whatsappNumber || !selectedProductId}
              className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
            >
              {isSaving ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Adding...</>
              ) : saved ? (
                "✓ Added"
              ) : (
                "Add Tracking"
              )}
            </Button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

export default function ComplianceTab() {
  const complianceRecords = useQuery(api.dosageCompliance.getComplianceRecords);
  const complianceStats = useQuery(api.dosageCompliance.getComplianceStats);
  const [showManualEntry, setShowManualEntry] = useState(false);

  const statusColors: Record<string, string> = {
    on_track: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    delayed: 'bg-amber-100 text-amber-700 border-amber-200',
    completed: 'bg-blue-100 text-blue-700 border-blue-200',
    dropped_off: 'bg-red-100 text-red-700 border-red-200',
  };

  const statusLabels: Record<string, string> = {
    on_track: 'On Track',
    delayed: 'Delayed',
    completed: 'Completed',
    dropped_off: 'Dropped Off',
  };

  if (!complianceStats) return <LoadingSkeleton />;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-foreground">Dosage Compliance Tracker</h2>
          <p className="text-sm text-muted-foreground mt-1">Track customer supplement courses and 3-month adherence</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={() => setShowManualEntry(true)}
            className="bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Manual Entry
          </Button>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20">
            <Activity className="h-4 w-4 text-emerald-600" />
            <span className="text-xs font-medium text-emerald-700">AI Tracking Active</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card rounded-xl p-4">
          <div className="flex items-center gap-2 mb-2"><Activity className="h-4 w-4 text-emerald-600" /><span className="text-xs font-medium text-muted-foreground">Total Tracked</span></div>
          <p className="text-2xl font-bold text-foreground">{complianceStats.total}</p>
        </div>
        <div className="glass-card rounded-xl p-4">
          <div className="flex items-center gap-2 mb-2"><CheckCircle className="h-4 w-4 text-emerald-600" /><span className="text-xs font-medium text-muted-foreground">On Track</span></div>
          <p className="text-2xl font-bold text-emerald-600">{complianceStats.onTrack}</p>
        </div>
        <div className="glass-card rounded-xl p-4">
          <div className="flex items-center gap-2 mb-2"><Pill className="h-4 w-4 text-blue-600" /><span className="text-xs font-medium text-muted-foreground">Completed</span></div>
          <p className="text-2xl font-bold text-blue-600">{complianceStats.completed}</p>
        </div>
        <div className="glass-card rounded-xl p-4">
          <div className="flex items-center gap-2 mb-2"><TrendingDown className="h-4 w-4 text-amber-600" /><span className="text-xs font-medium text-muted-foreground">Compliance Rate</span></div>
          <p className="text-2xl font-bold text-foreground">{complianceStats.complianceRate}%</p>
        </div>
      </div>

      {complianceStats.total > 0 && (
        <div className="glass-card rounded-xl p-5">
          <h3 className="text-sm font-bold text-foreground mb-4">Course Progress Overview</h3>
          <div className="space-y-3">
            {[
              { label: 'On Track', count: complianceStats.onTrack, color: 'from-emerald-400 to-emerald-500' },
              { label: 'Delayed', count: complianceStats.delayed, color: 'from-teal-400 to-teal-500' },
              { label: 'Completed', count: complianceStats.completed, color: 'from-blue-400 to-blue-500' },
            ].map(({ label, count, color }) => (
              <div key={label} className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground w-16">{label}</span>
                <div className="flex-1 h-3 bg-white/50 rounded-full overflow-hidden">
                  <div className={`h-full bg-gradient-to-r ${color} rounded-full`} style={{ width: `${(count / complianceStats.total) * 100}%` }} />
                </div>
                <span className="text-xs font-medium text-foreground w-8 text-right">{count}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-3">
        <h3 className="text-sm font-bold text-foreground">Customer Progress</h3>
        {!complianceRecords ? (
          <div className="glass-card rounded-xl p-8 text-center"><Loader2 className="h-6 w-6 animate-spin mx-auto text-emerald-600" /></div>
        ) : complianceRecords.length === 0 ? (
          <div className="glass-card rounded-xl p-8 text-center">
            <Activity className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
            <p className="text-sm text-muted-foreground">No compliance records yet. Click "Add Manual Entry" to start tracking customers.</p>
          </div>
        ) : (
          complianceRecords.map((record) => (
            <motion.div
              key={record._id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={`glass-card rounded-xl p-4 ${record.status === 'on_track' ? 'ring-2 ring-emerald-400/50' : record.status === 'completed' ? 'ring-2 ring-blue-400/50' : ''}`}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500/10 to-teal-500/10 flex items-center justify-center">
                    <Pill className="h-5 w-5 text-emerald-600" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-foreground">{record.customerName}</p>
                    <p className="text-xs text-muted-foreground">{record.productName}</p>
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-medium border ${statusColors[record.status]}`}>
                  {statusLabels[record.status]}
                </span>
              </div>

              <div className="mb-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-muted-foreground">Course Progress</span>
                  <span className="text-xs font-medium text-foreground">Cycle {record.currentCycle} of {record.totalCycles}</span>
                </div>
                <div className="h-2 bg-white/50 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${record.status === 'completed' ? 'bg-gradient-to-r from-blue-400 to-blue-600' : record.status === 'on_track' ? 'bg-gradient-to-r from-emerald-400 to-emerald-600' : record.status === 'delayed' ? 'bg-gradient-to-r from-amber-400 to-amber-600' : 'bg-gradient-to-r from-red-400 to-red-600'}`}
                    style={{ width: `${record.progressPercent}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center gap-4 mt-3 pt-3 border-t border-white/20">
                <span className="text-xs text-muted-foreground">Reminders: {record.reminderCount}</span>
                <span className="text-xs text-muted-foreground capitalize">Platform: {record.customerPlatform}</span>
                {record.daysUntilRestock !== undefined && record.daysUntilRestock > 0 && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Clock className="h-3 w-3" />Restock in {record.daysUntilRestock}d
                  </span>
                )}
                {record.isOverdue && (
                  <span className="text-xs text-red-600 font-medium">Overdue</span>
                )}
              </div>
            </motion.div>
          ))
        )}
      </div>

      <ManualEntryDialog open={showManualEntry} onClose={() => setShowManualEntry(false)} />
    </motion.div>
  );
}
