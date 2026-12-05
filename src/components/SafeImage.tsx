import { useState } from "react";
import { ImageOff, VideoOff } from "lucide-react";

/**
 * Never shows a broken-image icon. Renders a tasteful placeholder (or a
 * custom fallback) when the media fails to load, is missing, or has an
 * empty URL. Works for both images and videos.
 */
export function SafeImage({
  src,
  alt,
  className = "",
  kind = "image",
  fallbackLabel,
}: {
  src: string | undefined | null;
  alt: string;
  className?: string;
  kind?: "image" | "video";
  fallbackLabel?: string;
}) {
  const [failed, setFailed] = useState(false);
  const Icon = kind === "video" ? VideoOff : ImageOff;
  const valid = typeof src === "string" && src.length > 0 && !failed;

  if (!valid) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-emerald-500/10 to-teal-600/10 text-emerald-700/60 dark:text-emerald-400/50 ${className}`}
      >
        <Icon className="h-7 w-7" />
        {fallbackLabel && (
          <span className="px-3 text-center text-[11px] leading-tight text-muted-foreground">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  if (kind === "video") {
    return (
      <video
        src={src}
        controls
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
