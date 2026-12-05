import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StoreProductMedia } from "../components/store/StoreProductMedia";

const PRODUCT = {
  name: "NMN Coffee",
  officialPhotoUrl: "https://example.com/official.jpg",
  officialPhotoUrl2: null,
  activeOfficialPhoto: "1" as const,
  imageUrl: null,
  adImageUrls: ["https://example.com/ad.jpg"],
};

const SECOND_PRODUCT = {
  ...PRODUCT,
  name: "Probio 3+",
  officialPhotoUrl: "https://example.com/probio-official.jpg",
  adImageUrls: ["https://example.com/probio-ad.jpg"],
};

function mockReducedMotion(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches,
      media: "(prefers-reduced-motion: reduce)",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("store product media", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("stays still until the pointer rests on that product", () => {
    vi.useFakeTimers();
    mockReducedMotion(false);
    render(<StoreProductMedia product={PRODUCT} intervalMs={6000} />);

    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/official.jpg",
    );

    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/official.jpg",
    );

    fireEvent.mouseEnter(
      screen.getByRole("group", { name: /NMN Coffee photos/i }),
    );
    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/official.jpg",
    );

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/ad.jpg",
    );
  });

  it("only changes the product under the cursor", () => {
    vi.useFakeTimers();
    mockReducedMotion(false);
    render(
      <>
        <StoreProductMedia product={PRODUCT} intervalMs={6000} />
        <StoreProductMedia product={SECOND_PRODUCT} intervalMs={6000} />
      </>,
    );

    fireEvent.mouseEnter(
      screen.getByRole("group", { name: /NMN Coffee photos/i }),
    );
    act(() => {
      vi.advanceTimersByTime(6000);
    });

    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/ad.jpg",
    );
    expect(screen.getByRole("img", { name: "Probio 3+" })).toHaveAttribute(
      "src",
      "https://example.com/probio-official.jpg",
    );
  });

  it("stops when the pointer leaves and keeps the current photo", () => {
    vi.useFakeTimers();
    mockReducedMotion(false);
    render(<StoreProductMedia product={PRODUCT} intervalMs={6000} />);

    const group = screen.getByRole("group", { name: /NMN Coffee photos/i });
    fireEvent.mouseEnter(group);
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    fireEvent.mouseLeave(group);

    act(() => {
      vi.advanceTimersByTime(18000);
    });
    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/ad.jpg",
    );
  });

  it("stays still when reduced motion is requested", () => {
    vi.useFakeTimers();
    mockReducedMotion(true);
    render(<StoreProductMedia product={PRODUCT} intervalMs={6000} />);

    fireEvent.mouseEnter(
      screen.getByRole("group", { name: /NMN Coffee photos/i }),
    );
    act(() => {
      vi.advanceTimersByTime(18000);
    });

    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/official.jpg",
    );
  });

  it("lets the shopper choose a specific photo with the dots", () => {
    render(<StoreProductMedia product={PRODUCT} rotateOnHover={false} />);

    fireEvent.click(
      screen.getByRole("button", { name: /show photo 2 of 2/i }),
    );

    expect(screen.getByRole("img", { name: "NMN Coffee" })).toHaveAttribute(
      "src",
      "https://example.com/ad.jpg",
    );
  });

  it("never shows official or ad labels", () => {
    render(<StoreProductMedia product={PRODUCT} rotateOnHover={false} />);

    expect(screen.queryByText("Official photo")).not.toBeInTheDocument();
    expect(screen.queryByText("Ad photo")).not.toBeInTheDocument();
  });
});
