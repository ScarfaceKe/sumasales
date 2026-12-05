/**
 * THE OWNER'S RECOVERY SCREEN — rendered for real.
 *
 * What this pins (owner's words: "a place where i can search a email" and
 * "as the admin can access the password of any user after i enter the email"):
 *   1. an email + Search finds the member and shows WHICH account it is;
 *   2. the panel then offers a new password (pre-filled with a strong
 *      suggestion) and setting it shows the password back for handing over;
 *   3. an account with no email/password login is refused in plain language —
 *      no dead button, no pretend reset.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { findSpy, resetSpy, toastSuccess, hookOrder } = vi.hoisted(() => ({
  findSpy: vi.fn(),
  resetSpy: vi.fn(),
  toastSuccess: vi.fn(),
  hookOrder: { n: 0 },
}));

// The card calls TWO mutations per render, always in this order:
//   1) adminAccounts.findMember   2) adminAccounts.resetMemberPassword
vi.mock("convex/react", () => ({
  useMutation: () => (hookOrder.n++ % 2 === 0 ? findSpy : resetSpy),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: vi.fn(), info: vi.fn() },
}));

import { AdminMemberRecoveryCard, suggestPassword } from "../components/admin/MemberRecovery";

const MEMBER = {
  userId: "u1",
  name: "Philip Kimuyu",
  email: "philipkim295@gmail.com",
  username: "dr_philiphkim",
  whatsappNumber: "+254724379652",
  emailVerified: true,
  hasPasswordLogin: true,
  passwordEmail: "philipkim295@gmail.com",
  plan: "premium",
  premiumGranted: true,
  isGuest: false,
  joinedAt: Date.now() - 86_400_000,
  activeSessions: 2,
};

async function search(term: string) {
  render(<AdminMemberRecoveryCard adminPassword="secret-admin" />);
  fireEvent.change(screen.getByPlaceholderText(/member@email\.com/i), {
    target: { value: term },
  });
  fireEvent.click(screen.getByRole("button", { name: /search/i }));
  await waitFor(() => expect(findSpy).toHaveBeenCalled());
}

beforeEach(() => {
  findSpy.mockReset();
  resetSpy.mockReset();
  toastSuccess.mockReset();
  hookOrder.n = 0;
});

afterEach(() => cleanup());

describe("admin member lookup", () => {
  it("searches by the typed email with the admin password", async () => {
    findSpy.mockResolvedValue(MEMBER);
    await search("philipkim295@gmail.com");

    expect(findSpy).toHaveBeenCalledWith({
      adminPassword: "secret-admin",
      query: "philipkim295@gmail.com",
    });
    expect(await screen.findByText("Philip Kimuyu")).toBeInTheDocument();
    expect(
      screen.getByText(/philipkim295@gmail\.com · @dr_philiphkim/),
    ).toBeInTheDocument();
    expect(screen.getByText(/2 active devices/i)).toBeInTheDocument();
  });

  it("says honestly when no account uses the address", async () => {
    findSpy.mockResolvedValue(null);
    await search("nobody@example.com");

    expect(await screen.findByText(/No Sumasales account uses/i)).toBeInTheDocument();
  });
});

describe("recovering the password", () => {
  it("offers a strong suggestion, writes it, and hands it back once", async () => {
    findSpy.mockResolvedValue(MEMBER);
    resetSpy.mockResolvedValue({ ...MEMBER, signedOutDevices: 2 });
    await search("philipkim295@gmail.com");

    const field = (await screen.findByPlaceholderText(
      /New password/i,
    )) as HTMLInputElement;
    const suggested = field.value;
    expect(suggested.length).toBeGreaterThanOrEqual(8);
    expect(suggested).toMatch(/[A-Za-z]/);
    expect(suggested).toMatch(/[0-9]/);
    // The owner is told plainly that the old password cannot be read back.
    expect(
      screen.getByText(/Nobody —\s*including you — can see the old one/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /set password/i }));

    await waitFor(() =>
      expect(resetSpy).toHaveBeenCalledWith({
        adminPassword: "secret-admin",
        query: "philipkim295@gmail.com",
        newPassword: suggested,
      }),
    );
    expect(
      await screen.findByText(/New password set — it works right now/i),
    ).toBeInTheDocument();
    expect(screen.getByText(suggested)).toBeInTheDocument();
    // The owner can hand it over straight away…
    expect(screen.getByRole("button", { name: /copy/i })).toBeInTheDocument();
    const waLink = screen.getByRole("link", { name: /send on whatsapp/i });
    expect(waLink.getAttribute("href")).toContain("https://wa.me/254724379652");
    expect(waLink.getAttribute("href")).toContain(encodeURIComponent(suggested));
  });

  it("never writes a password to a stale search (the box was edited)", async () => {
    findSpy.mockResolvedValue(MEMBER);
    await search("philipkim295@gmail.com");
    expect(await screen.findByPlaceholderText(/New password/i)).toBeInTheDocument();

    // The owner starts typing a different address without searching yet.
    fireEvent.change(screen.getByPlaceholderText(/member@email\.com/i), {
      target: { value: "someone.else@gmail.com" },
    });

    const setButton = screen.getByRole("button", { name: /set password/i });
    expect(setButton).toBeDisabled();
    expect(screen.getByText(/search box changed/i)).toBeInTheDocument();
    fireEvent.click(setButton);
    expect(resetSpy).not.toHaveBeenCalled();
  });

  it("refuses a guest account in plain language instead of pretending", async () => {
    findSpy.mockResolvedValue({
      ...MEMBER,
      isGuest: true,
      hasPasswordLogin: false,
      passwordEmail: null,
      email: null,
      username: "guestuser",
      whatsappNumber: null,
    });
    await search("@guestuser");

    expect(await screen.findByText(/This is a guest account/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /set password/i }),
    ).not.toBeInTheDocument();
  });
});

describe("wired into the admin panel", () => {
  const admin = readFileSync(resolve(__dirname, "../pages/Admin.tsx"), "utf8");

  it("is mounted in the Distributors tab with the panel's admin password", () => {
    // The bug class this catches: a finished card that nobody rendered.
    expect(admin).toContain(
      "<AdminMemberRecoveryCard adminPassword={adminPassword} />",
    );
    expect(admin).toContain("import { AdminMemberRecoveryCard }");
  });
});

describe("suggestPassword", () => {
  it("is long enough, mixed, and different each time", () => {
    const a = suggestPassword();
    const b = suggestPassword();
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(a).toMatch(/[A-Za-z]/);
    expect(a).toMatch(/[0-9]/);
    expect(a).not.toBe(b);
    // No characters that get misread when the owner reads it out loud.
    expect(a).not.toMatch(/[0O1lI]/);
  });
});
