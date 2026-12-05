import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { storeProductPhotos } from "@/lib/storeProductPhotos";

type ProductLike = Parameters<typeof storeProductPhotos>[0];

function ProductImage({
  src,
  alt,
  priority,
}: {
  src: string;
  alt: string;
  priority: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#6b8aa3]">
        <ImageOff className="h-8 w-8" />
        <span className="px-4 text-center text-[11px] font-medium">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      onError={() => setFailed(true)}
      className="max-h-full max-w-full object-contain drop-shadow-[0_18px_22px_rgba(78,123,160,0.16)] transition-transform duration-500 group-hover/media:-translate-y-1"
    />
  );
}

/**
 * Soft powder-blue product stage with a calm hover-only gallery.
 *
 * Every card used to start its own 4.2s timer on mount, so every product
 * changed at the same moment. The stage is still now: it only advances while
 * the pointer rests on THIS product, and each change is a slow crossfade.
 */
export function StoreProductMedia({
  product,
  className = "",
  priority = false,
  rotateOnHover = true,
  intervalMs = 6000,
}: {
  product: ProductLike;
  className?: string;
  priority?: boolean;
  rotateOnHover?: boolean;
  intervalMs?: number;
}) {
  const photos = storeProductPhotos(product);
  const photoKey = photos.map((photo) => photo.url).join("|");
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);

  // A different product (or a changed gallery) starts on its first photo.
  useEffect(() => {
    setIndex(0);
  }, [photoKey]);

  useEffect(() => {
    if (!rotateOnHover || !hovered || photos.length <= 1) return;
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % photos.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [rotateOnHover, hovered, intervalMs, photoKey, photos.length]);

  const activeIndex = photos.length > 0 ? index % photos.length : 0;
  const photoCount = photos.length;

  return (
    <div
      role="group"
      aria-label={`${product.name ?? "Product"} photos`}
      className={`group/media relative overflow-hidden ${className}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-white/80 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-14 -left-10 h-36 w-36 rounded-full bg-[#cfe7fa]/70 blur-2xl" />

      {photoCount > 0 ? (
        photos.map((photo, i) => {
          const active = i === activeIndex;
          return (
            <div
              key={photo.url}
              aria-hidden={!active}
              className={`absolute inset-0 flex items-center justify-center p-6 pb-10 transition-opacity duration-700 ease-in-out sm:p-7 sm:pb-11 ${
                active ? "opacity-100" : "pointer-events-none opacity-0"
              }`}
            >
              <ProductImage
                src={photo.url}
                alt={product.name ?? "Product"}
                priority={priority && i === 0}
              />
            </div>
          );
        })
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#7b9bb3]">
          <ImageOff className="h-8 w-8" />
          <span className="px-4 text-center text-[11px] font-medium">
            {product.name ?? "Product photo coming soon"}
          </span>
        </div>
      )}

      {photoCount > 1 && (
        <div className="absolute bottom-1.5 left-0 right-0 z-10 flex justify-center gap-0.5">
          {photos.map((photo, i) => (
            <button
              key={`${photo.url}-${i}`}
              type="button"
              aria-label={`Show photo ${i + 1} of ${photoCount} for ${product.name ?? "product"}`}
              aria-pressed={i === activeIndex}
              onClick={() => setIndex(i)}
              className="flex h-7 w-7 items-center justify-center rounded-full"
            >
              <span
                className={`h-2 rounded-full transition-all duration-300 ${
                  i === activeIndex
                    ? "w-5 bg-[#245b82]"
                    : "w-2 bg-[#9fc2da]/70 group-hover/media:bg-[#6d9bbd]"
                }`}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
