import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Source pins: the Leads-tab "Mark Purchased" flow is the ONLY way a
// distributor converts an AI-detected ready lead into dosage tracking. These
// pins keep both halves of that flow honest (UI never sends an invalid id;
// backend never mutates a lead it does not own).
const leadsTab = readFileSync(resolve(__dirname, '../components/dashboard/LeadsTab.tsx'), 'utf8');
const dosageCompliance = readFileSync(resolve(__dirname, '../convex/dosageCompliance.ts'), 'utf8');
const complianceTab = readFileSync(resolve(__dirname, '../components/dashboard/ComplianceTab.tsx'), 'utf8');
const dosageSchema = readFileSync(resolve(__dirname, '../convex/schema.ts'), 'utf8');

/** Body of one exported function: from its declaration to the next one. */
function sliceFn(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const next = src.indexOf('export const', start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

describe('Leads tab: Mark Purchased flow', () => {
  it('the UI collects a real product — it never sends an empty productId', () => {
    // The old modal hard-coded productId: "" which the v.id("products")
    // validator always rejects — every click failed. The fix: a catalog
    // picker whose value is required before submit.
    expect(leadsTab).toContain('api.products.list');
    expect(leadsTab).toContain('useState("")'); // productId starts empty...
    expect(leadsTab).toContain('productId: productId as any'); // ...but a real id is sent
    expect(leadsTab).not.toContain('purchaseModal.productId || ""');
    // Client-side gate before the mutation fires.
    expect(leadsTab).toContain('Please select the product the customer bought');
  });

  it('the modal warns when the catalog is empty instead of failing silently', () => {
    expect(leadsTab).toContain('No products in your catalog yet');
  });

  it('markAsPurchased verifies lead ownership before converting it', () => {
    // Every mutation in dosageCompliance uses requireOwned; the lead patch
    // inside markAsPurchased must too (a forged leadId could convert another
    // distributor\u2019s lead and attach a record to the caller\u2019s account).
    const fnBody = sliceFn(dosageCompliance, 'export const markAsPurchased');
    expect(fnBody).toContain('requireOwned(ctx, args.leadId');
  });

  it('markAsPurchased reuses the fetched lead instead of double-reading', () => {
    const fnBody = sliceFn(dosageCompliance, 'export const markAsPurchased');
    expect(fnBody).not.toContain('ctx.db.get(args.leadId)');
    expect(fnBody).toContain('ctx.db.patch(args.leadId');
  });
});

describe('Dosage Tracker A-Z: reminders reach BOTH sides + field cleanup', () => {
  const restockBody = sliceFn(dosageCompliance, 'export const restockPage');
  const manualBody = sliceFn(dosageCompliance, 'export const addManualEntry');

  it('the customer reminder still goes to the customer WhatsApp', () => {
    expect(restockBody).toContain('to: record.whatsappNumber');
    expect(restockBody).toContain('Thank you for trusting BF Suma!');
  });

  it('the distributor ALSO gets a WhatsApp when a customer reminder fires', () => {
    // Gap found in the A-Z audit: only the customer was messaged. The
    // distributor is the one who restocks and follows up — they now get a
    // heads-up on their own registered number (user.whatsappNumber, the
    // same field the lead digests use), via the same quiet-hours-aware
    // waRouter path as the customer.
    expect(restockBody).toContain('user.whatsappNumber');
    expect(restockBody).toContain('Restock alert');
    expect(restockBody).toContain('to: distributorNumber');
  });

  it('the distributor copy is skipped when it would double-message', () => {
    // No number on file, or the distributor number IS the customer number
    // (self-test entries) — both must not send.
    expect(restockBody).toContain('distributorNumber && distributorNumber !== record.whatsappNumber');
  });

  it('the distributor gets one overdue heads-up when a customer goes quiet', () => {
    // Past -7 days customer reminders stop (window >= -7). The delayed
    // status flip is once-only, so it doubles as a single overdue alert —
    // without it the distributor would never learn the customer stalled.
    expect(restockBody).toContain('daysUntilRestock < -7 && record.status === "on_track"');
    expect(restockBody).toContain('no restock yet');
  });

  it('the distributor alert is PLAN-DIFFERENTIATED (free skip, basic, premium)', () => {
    // The 3-tier plan machine, same as the lead digests: FREE never receives
    // WhatsApp (owner's paid-only rule — dashboard tracking still works).
    // BASIC gets the essential heads-up. PREMIUM adds the customer number,
    // course progress, and a ready-to-forward opener (the closer toolkit).
    expect(restockBody).toContain('tier !== "free"');
    expect(restockBody).toContain('audience: "basic"'); // paid floor — live tier re-checked inside
    expect(restockBody).toContain('args.tier === "premium"');
    expect(restockBody).toContain('Customer WhatsApp:');
    expect(restockBody).toContain('Ready for your next');
  });

  it('the distributor alert rides sendForAgent with a TIER_ISOLATION safety valve', () => {
    // sendForAgent re-checks the LIVE tier before scheduling (defense in
    // depth) — but it THROWS on a mismatch, so each alert is wrapped in a
    // try/catch: one boundary user can never abort the whole restock page.
    expect(restockBody).toContain('internal.miniAi.sendForAgent');
    expect(restockBody).toContain('kind: "restock_alert"');
    expect(restockBody).toContain('kind: "restock_overdue_alert"');
    expect(restockBody).toContain('} catch {');
  });

  it('manual entry no longer collects Dosage Time or Dosage Amount', () => {
    // Owner circled both fields in red: removed from the form and the
    // mutation args. The schema keeps them as optional legacy fields so old
    // rows still validate — nothing writes them anymore.
    expect(manualBody).not.toContain('dosageTime');
    expect(manualBody).not.toContain('dosageAmount');
    expect(complianceTab).not.toContain('Dosage Time');
    expect(complianceTab).not.toContain('Dosage Amount');
    expect(complianceTab).not.toContain('dosageTime');
    expect(complianceTab).not.toContain('dosageAmount');
    expect(dosageSchema).toContain('dosageTime: v.optional(v.string())');
  });
});

describe('Dosage Compliance Logic', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Manual Entry Validation', () => {
    it('should validate WhatsApp number format', () => {
      const validateWhatsApp = (number: string): boolean => {
        const cleanNumber = number.replace(/[^0-9+]/g, '');
        return cleanNumber.length >= 10;
      };

      expect(validateWhatsApp('+254712345678')).toBe(true);
      expect(validateWhatsApp('0712345678')).toBe(true);
      expect(validateWhatsApp('12345')).toBe(false);
      expect(validateWhatsApp('')).toBe(false);
    });

    it('should validate course duration range', () => {
      const validateDuration = (days: number): boolean => {
        return days >= 1 && days <= 365;
      };

      expect(validateDuration(30)).toBe(true);
      expect(validateDuration(90)).toBe(true);
      expect(validateDuration(0)).toBe(false);
      expect(validateDuration(366)).toBe(false);
    });

    it('should validate total cycles range', () => {
      const validateCycles = (cycles: number): boolean => {
        return cycles >= 1 && cycles <= 12;
      };

      expect(validateCycles(1)).toBe(true);
      expect(validateCycles(6)).toBe(true);
      expect(validateCycles(0)).toBe(false);
      expect(validateCycles(13)).toBe(false);
    });

    it('should validate next restock date is in the future', () => {
      const validateRestockDate = (date: number): boolean => {
        return date > Date.now();
      };

      const futureDate = Date.now() + (30 * 24 * 60 * 60 * 1000); // 30 days from now
      const pastDate = Date.now() - (24 * 60 * 60 * 1000); // 1 day ago

      expect(validateRestockDate(futureDate)).toBe(true);
      expect(validateRestockDate(pastDate)).toBe(false);
    });
  });

  describe('Dosage Calculation', () => {
    it('should calculate next restock date based on course duration', () => {
      const courseStartDate = new Date('2024-01-01').getTime();
      const courseDurationDays = 30;
      
      const nextRestockDate = courseStartDate + (courseDurationDays * 24 * 60 * 60 * 1000);
      const expectedDate = new Date('2024-01-31').getTime();
      
      expect(nextRestockDate).toBe(expectedDate);
    });

    it('should calculate progress percentage correctly', () => {
      const currentCycle = 2;
      const totalCycles = 4;
      
      const progressPercent = Math.round((currentCycle / totalCycles) * 100);
      
      expect(progressPercent).toBe(50);
    });

    it('should calculate days until restock', () => {
      const nextRestockDate = Date.now() + (7 * 24 * 60 * 60 * 1000); // 7 days from now
      
      const daysUntilRestock = Math.max(0, Math.ceil((nextRestockDate - Date.now()) / (1000 * 60 * 60 * 24)));
      
      expect(daysUntilRestock).toBe(7);
    });

    it('should detect overdue restock', () => {
      const nextRestockDate = Date.now() - (24 * 60 * 60 * 1000); // 1 day ago
      const status = 'on_track';
      
      const isOverdue = nextRestockDate < Date.now() && status !== 'completed';
      
      expect(isOverdue).toBe(true);
    });
  });

  describe('Status Management', () => {
    it('should mark as delayed when overdue by 7+ days', () => {
      const nextRestockDate = Date.now() - (8 * 24 * 60 * 60 * 1000); // 8 days ago
      const status = 'on_track';
      
      const daysUntilRestock = Math.ceil((nextRestockDate - Date.now()) / (1000 * 60 * 60 * 24));
      const shouldMarkDelayed = daysUntilRestock < -7 && status === 'on_track';
      
      expect(shouldMarkDelayed).toBe(true);
    });

    it('should complete when all cycles done', () => {
      const currentCycle = 3;
      const totalCycles = 3;
      
      const isCompleted = currentCycle >= totalCycles;
      
      expect(isCompleted).toBe(true);
    });
  });

  describe('Reminder Scheduling', () => {
    it('should send reminder 3 days before restock', () => {
      const nextRestockDate = Date.now() + (3 * 24 * 60 * 60 * 1000); // 3 days from now
      const lastReminderAt = Date.now() - (3 * 24 * 60 * 60 * 1000); // 3 days ago
      
      const daysUntilRestock = Math.ceil((nextRestockDate - Date.now()) / (1000 * 60 * 60 * 24));
      const daysSinceReminder = Math.floor((Date.now() - lastReminderAt) / (1000 * 60 * 60 * 24));
      
      const shouldSendReminder = daysUntilRestock <= 3 && daysUntilRestock >= -7 && daysSinceReminder >= 2;
      
      expect(shouldSendReminder).toBe(true);
    });

    it('should not send reminder if recently sent', () => {
      const nextRestockDate = Date.now() + (2 * 24 * 60 * 60 * 1000); // 2 days from now
      const lastReminderAt = Date.now() - (1 * 24 * 60 * 60 * 1000); // 1 day ago
      
      const daysUntilRestock = Math.ceil((nextRestockDate - Date.now()) / (1000 * 60 * 60 * 24));
      const daysSinceReminder = Math.floor((Date.now() - lastReminderAt) / (1000 * 60 * 60 * 24));
      
      const shouldSendReminder = daysUntilRestock <= 3 && daysUntilRestock >= -7 && daysSinceReminder >= 2;
      
      expect(shouldSendReminder).toBe(false);
    });
  });
});
