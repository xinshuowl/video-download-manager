import { useState } from 'react';
import { cn } from '@/lib/cn';
import type { Platform } from '@/lib/types';

const PLATFORM_GRADIENTS: Record<Platform, string> = {
  youtube: 'from-red-500 to-rose-600',
  bilibili: 'from-pink-400 to-sky-400',
  vimeo: 'from-sky-400 to-blue-700',
  x: 'from-slate-700 to-slate-900',
  tiktok: 'from-cyan-400 to-rose-500',
  douyin: 'from-neutral-900 to-rose-500',
  instagram: 'from-amber-400 to-fuchsia-600',
  unknown: 'from-slate-500 to-slate-700',
};

export function Thumbnail({
  src,
  platform,
  title,
  className,
}: {
  src: string | null | undefined;
  platform: Platform;
  title: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const showImage = src && !failed;

  if (showImage) {
    return (
      <img
        src={src}
        alt={title}
        loading="lazy"
        onError={() => setFailed(true)}
        className={cn('object-cover', className)}
      />
    );
  }

  return (
    <div
      className={cn(
        'flex items-center justify-center bg-gradient-to-br text-white',
        PLATFORM_GRADIENTS[platform],
        className,
      )}
    >
      <span className="text-lg font-bold">{title.slice(0, 1) || 'V'}</span>
    </div>
  );
}
