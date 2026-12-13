import { Bookmark, Eye, Heart, Lock, ShieldCheck, Star, Code2 } from 'lucide-react';
import type { AppRoute, Creation } from '../types';

interface CreationCardProps {
  creation: Creation;
  onNavigate: (route: AppRoute) => void;
  onToggleSave?: (id: string) => void;
}

export function CreationCard({ creation, onNavigate, onToggleSave }: CreationCardProps) {
  const bytesLabel =
    creation.byteSize >= 1024
      ? `${(creation.byteSize / 1024).toFixed(1)} KB`
      : `${creation.byteSize} B`;

  return (
    <article className="group rounded-xl bg-[#0F1116] hairline hover:border-blue-500/40 transition-colors flex flex-col overflow-hidden">
      {/* Visual Preview / Thumbnail */}
      <button
        type="button"
        onClick={() => onNavigate({ page: 'project', id: creation.id })}
        className="relative aspect-[16/10] w-full bg-[#090A0D] hairline-b overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {creation.thumbnailUrl ? (
          <img
            src={creation.thumbnailUrl}
            alt={creation.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full p-4 flex flex-col justify-between bg-[radial-gradient(ellipse_at_top_right,rgba(37,99,235,0.12),transparent_60%)]">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
              <span>{creation.isSingleFile ? 'index.html' : 'html · css · js'}</span>
              <Code2 className="w-3.5 h-3.5 text-blue-400/70" />
            </div>
            <pre className="text-[11px] font-mono text-zinc-400/90 leading-relaxed overflow-hidden line-clamp-4 select-none">
              {creation.htmlCode.slice(0, 220)}
            </pre>
            <div className="h-px w-full bg-gradient-to-r from-blue-500/40 via-zinc-700/30 to-transparent" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent opacity-60 pointer-events-none" />
        <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] text-zinc-200">
          <span className="font-mono tabular-nums">
            {creation.lineCount.toLocaleString()} lines · {bytesLabel}
          </span>
          {creation.visibility !== 'public' && (
            <span className="flex items-center gap-1 text-amber-300 font-medium">
              <Lock className="w-3 h-3" />
              {creation.visibility === 'invite' ? 'Invite' : 'Private'}
            </span>
          )}
        </div>
      </button>

      {/* Card Body — Zero-Pill Metadata Discipline */}
      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
        <div>
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'project', id: creation.id })}
              className="text-left text-[15px] font-semibold text-zinc-100 hover:text-blue-400 transition-colors line-clamp-1"
            >
              {creation.title}
            </button>
            {onToggleSave && (
              <button
                type="button"
                aria-label={creation.savedByViewer ? `Unsave ${creation.title}` : `Save ${creation.title}`}
                onClick={() => onToggleSave(creation.id)}
                className={`p-1.5 rounded-md transition-colors shrink-0 ${
                  creation.savedByViewer
                    ? 'text-blue-400 bg-blue-500/10'
                    : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.04]'
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" fill={creation.savedByViewer ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>

          <p className="mt-1.5 text-xs text-zinc-400 line-clamp-2 leading-relaxed">
            {creation.description}
          </p>
        </div>

        <div className="pt-2 hairline-t space-y-2">
          {/* Unboxed tag text */}
          {creation.tags.length > 0 && (
            <div className="text-[11px] text-zinc-500 truncate">
              {creation.tags.slice(0, 4).join(' · ')}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'profile', username: creation.authorUsername })}
              className="flex items-center gap-1.5 text-zinc-300 hover:text-blue-400 transition-colors truncate"
              title={
                creation.collaborators && creation.collaborators.length > 0
                  ? `With ${creation.collaborators.map((c) => `@${c.username}`).join(', ')}`
                  : undefined
              }
            >
              <span className="truncate font-medium">@{creation.authorUsername}</span>
              {creation.authorTrusted && (
                <ShieldCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" aria-label="Trusted Creator" />
              )}
              {creation.collaborators && creation.collaborators.length > 0 && (
                <span className="text-[11px] text-zinc-500 shrink-0">
                  +{creation.collaborators.length}
                </span>
              )}
            </button>

            <div className="flex items-center gap-3 text-zinc-400 tabular-nums shrink-0 text-[11px]">
              <span className="flex items-center gap-1">
                <Eye className="w-3 h-3" />
                {creation.viewsCount}
              </span>
              <span className="flex items-center gap-1">
                <Heart className="w-3 h-3" />
                {creation.likesCount}
              </span>
              {creation.ratingCount > 0 && (
                <span className="flex items-center gap-1 text-amber-400">
                  <Star className="w-3 h-3 fill-amber-400" />
                  {creation.avgRating}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
