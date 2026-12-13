import type { ReactNode } from 'react';

function parseInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Match `code`, **bold**, *italic*, or [label](https://url)
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https:\/\/[^\s)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}-${tokenIdx++}`;
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={k} className="px-1.5 py-0.5 rounded bg-black/40 text-blue-300 font-mono text-[11px]">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={k} className="font-semibold text-zinc-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={k} className="italic text-zinc-200">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={k}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-400 underline hover:text-blue-300 break-all"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIdx = tokenRe.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

export function SafeMarkdown({ content }: { content: string }) {
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-1.5 text-xs text-zinc-200 leading-relaxed break-words">
      {segments.map((seg, idx) => {
        if (seg.startsWith('```') && seg.endsWith('```') && seg.length >= 6) {
          const inner = seg.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '');
          return (
            <pre
              key={`code-${idx}`}
              className="p-2.5 rounded-lg bg-[#090A0D] hairline font-mono text-[11px] text-blue-200 overflow-x-auto"
            >
              {inner}
            </pre>
          );
        }

        const lines = seg.split('\n');
        return lines.map((line, lIdx) => {
          const trimmed = line.trim();
          if (!trimmed) return <div key={`sp-${idx}-${lIdx}`} className="h-1" />;
          if (trimmed.startsWith('### ')) {
            return (
              <div key={`h3-${idx}-${lIdx}`} className="font-[Outfit] font-semibold text-sm text-zinc-100">
                {parseInlineMarkdown(trimmed.slice(4), `h3-${idx}-${lIdx}`)}
              </div>
            );
          }
          if (trimmed.startsWith('## ')) {
            return (
              <div key={`h2-${idx}-${lIdx}`} className="font-[Outfit] font-semibold text-base text-zinc-100">
                {parseInlineMarkdown(trimmed.slice(3), `h2-${idx}-${lIdx}`)}
              </div>
            );
          }
          if (trimmed.startsWith('# ')) {
            return (
              <div key={`h1-${idx}-${lIdx}`} className="font-[Outfit] font-bold text-base text-zinc-100">
                {parseInlineMarkdown(trimmed.slice(2), `h1-${idx}-${lIdx}`)}
              </div>
            );
          }
          if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
            return (
              <div key={`li-${idx}-${lIdx}`} className="flex items-start gap-1.5 pl-1">
                <span className="text-blue-400">•</span>
                <span>{parseInlineMarkdown(trimmed.slice(2), `li-${idx}-${lIdx}`)}</span>
              </div>
            );
          }
          return <p key={`p-${idx}-${lIdx}`}>{parseInlineMarkdown(line, `p-${idx}-${lIdx}`)}</p>;
        });
      })}
    </div>
  );
}
