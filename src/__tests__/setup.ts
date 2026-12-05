import "@testing-library/jest-dom/vitest";

/**
 * jsdom does not implement WebCrypto's subtle API, but code under test
 * (passwordUtils, auth key handling) relies on `crypto.subtle` and
 * `crypto.getRandomValues`. Node exposes both via `node:crypto`'s webcrypto —
 * install it on globalThis when the jsdom-provided crypto is incomplete.
 */
import { webcrypto } from "node:crypto";

const g = globalThis as unknown as { crypto?: Crypto };
if (typeof g.crypto === "undefined" || !g.crypto.subtle) {
  Object.defineProperty(globalThis, "crypto", {
    value: webcrypto as unknown as Crypto,
    writable: true,
    configurable: true,
  });
}

/**
 * jsdom does not implement IntersectionObserver, but the storefront's
 * scroll-reveal sections use Framer Motion's `whileInView`. The mock reports
 * every observed element as already visible so tests exercise the settled UI.
 */
if (typeof globalThis.IntersectionObserver === "undefined") {
  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null = null;
    readonly rootMargin = "0px";
    readonly thresholds = [0];

    constructor(private readonly callback: IntersectionObserverCallback) {}

    observe(target: Element) {
      this.callback(
        [
          {
            boundingClientRect: target.getBoundingClientRect(),
            intersectionRatio: 1,
            intersectionRect: target.getBoundingClientRect(),
            isIntersecting: true,
            rootBounds: null,
            target,
            time: 0,
          },
        ],
        this,
      );
    }

    unobserve() {}
    disconnect() {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  Object.defineProperty(globalThis, "IntersectionObserver", {
    value: MockIntersectionObserver,
    writable: true,
    configurable: true,
  });
}
