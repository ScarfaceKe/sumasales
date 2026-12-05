type ProductLike = {
  name?: string;
  imageUrl?: string | null;
  officialPhotoUrl?: string | null;
  officialPhotoUrl2?: string | null;
  activeOfficialPhoto?: string | null;
  adImageUrls?: string[] | null;
};

export type StoreProductPhoto = {
  url: string;
};

/**
 * The storefront shows the complete pack, never a cropped label.
 *
 * Order is intentional: the active official photo first, then the other
 * official slot, then the catalogue fallback, then the distributor's ad
 * photos. Every URL is de-duplicated because the same upload can appear in
 * more than one product field.
 */
export function storeProductPhotos(product: ProductLike): StoreProductPhoto[] {
  const officialCandidates =
    product.activeOfficialPhoto === "2"
      ? [product.officialPhotoUrl2, product.officialPhotoUrl, product.imageUrl]
      : [product.officialPhotoUrl, product.officialPhotoUrl2, product.imageUrl];

  const seen = new Set<string>();
  const photos: StoreProductPhoto[] = [];
  const add = (raw: string | null | undefined) => {
    const url = raw?.trim();
    if (!url || seen.has(url)) return;
    seen.add(url);
    photos.push({ url });
  };

  for (const url of officialCandidates) add(url);
  for (const url of product.adImageUrls ?? []) add(url);
  return photos;
}
