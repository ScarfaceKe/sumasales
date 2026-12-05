import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Resolve the active official photo for a product.
 * Respects the admin's active photo selection ("1" or "2").
 * Falls back through: active slot → other slot → imageUrl → null.
 */
export function resolveActivePhoto(product: {
  officialPhotoUrl?: string | null;
  officialPhotoUrl2?: string | null;
  activeOfficialPhoto?: string | null;
  imageUrl?: string | null;
}): string | null {
  const activeSlot = product.activeOfficialPhoto ?? "1";
  if (activeSlot === "2") {
    return product.officialPhotoUrl2 || product.officialPhotoUrl || product.imageUrl || null;
  }
  return product.officialPhotoUrl || product.officialPhotoUrl2 || product.imageUrl || null;
}
