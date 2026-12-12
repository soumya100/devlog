import React, { useState } from 'react';

export function normalizeArticleImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (!import.meta.env.PROD && /^\/uploads\/[a-f0-9]{36}\.(?:jpg|png|webp|gif)$/.test(value)) return new URL(value, window.location.origin).href;
  try {
    const url = new URL(value.trim());
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function ImageSource({ src, alt, className, loading }) {
  const [failed, setFailed] = useState(false);
  return failed || !src ? (
    <span className="article-image-frame">
      <span className="article-image-fallback" role="status">{alt ? alt + ' — ' : ''}Image unavailable. Use a publicly accessible direct image URL or upload the image.</span>
    </span>
  ) : (
    <span className="article-image-frame">
      <img className={className} src={src} alt={alt} loading={loading} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    </span>
  );
}

export default function ArticleImage({ src, alt = '', className = 'article-inline-image', loading = 'lazy' }) {
  const normalized = normalizeArticleImageUrl(src);
  return <ImageSource key={normalized || 'invalid'} src={normalized} alt={alt} className={className} loading={loading} />;
}
