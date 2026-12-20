import { useState } from 'react';
import { initialsOf } from '../lib/format';

interface AvatarProps {
  name: string;
  src?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  online?: boolean;
}

const sizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-9 h-9 text-xs',
  lg: 'w-11 h-11 text-sm',
};

const palette = [
  'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/80 dark:text-indigo-300',
  'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  'bg-sky-100 text-sky-700 dark:bg-sky-950/80 dark:text-sky-300',
  'bg-teal-100 text-teal-700 dark:bg-teal-950/80 dark:text-teal-300',
  'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300',
];

function colorFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}

export function Avatar({ name, src, size = 'md', online }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src && !failed);

  return (
    <div className="relative inline-flex shrink-0">
      {showImage ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`${sizeClasses[size]} rounded-lg object-cover bg-slate-200 dark:bg-slate-800`}
        />
      ) : (
        <div
          className={`${sizeClasses[size]} ${colorFor(name)} rounded-lg font-semibold flex items-center justify-center select-none`}
          aria-hidden="true"
        >
          {initialsOf(name)}
        </div>
      )}
      {online && (
        <span
          className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#111827]"
          title="Online now"
        />
      )}
    </div>
  );
}
