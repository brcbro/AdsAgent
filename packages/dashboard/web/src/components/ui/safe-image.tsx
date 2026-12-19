import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from "react";

/**
 * An image that shows `fallback` instead of the browser's broken-image icon when it cannot load. HeyGen preview
 * links are signed and expire, so a presenter picked weeks ago often has a dead preview URL.
 */
export function SafeImage({ src, fallback, ...props }: ImgHTMLAttributes<HTMLImageElement> & { src?: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <>{fallback}</>;
  return <img src={src} {...props} onError={() => setFailed(true)} />;
}
