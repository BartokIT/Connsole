import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownContentProps {
  text: string;
}

function renderInline(line: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: `code`, **bold**, *italic*, [label](https://...)
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(line.slice(lastIdx, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 mx-0.5 bg-[#0A0E16] border border-[#242F43] rounded font-mono text-[11px] text-[#7DD3FC]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic text-[#E2E8F0]">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={key}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer"
            className="text-[#4CC2FF] hover:underline"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIdx = match.index + token.length;
  }

  if (lastIdx < line.length) {
    nodes.push(line.slice(lastIdx));
  }
  return nodes;
}

const CodeBlock: React.FC<{ lang: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-2 rounded border border-[#243046] bg-[#080B10] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1 bg-[#101520] border-b border-[#1E2738] text-[10.5px] font-mono text-[#8B98AD]">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[#9AA7BC] hover:text-white cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[#4ADE80]" />
              <span className="text-[#4ADE80]">Copiato</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copia</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto font-mono text-[11.5px] leading-relaxed text-[#D8E1EB] whitespace-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((cell) => {
    const starts = cell.startsWith(':');
    const ends = cell.endsWith(':');
    if (starts && ends) return 'center';
    if (ends) return 'right';
    return 'left';
  });
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({ text }) => {
  if (!text) return null;

  // Split by fenced code blocks (supports partial unclosed fences while streaming)
  const segments: Array<{ type: 'text' | 'code'; content: string; lang?: string }> = [];
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)(?:```|$)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ type: 'text', content: text.slice(lastIdx, match.index) });
    }
    segments.push({
      type: 'code',
      lang: match[1] || '',
      content: match[2].replace(/\r?\n$/, ''),
    });
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < text.length) {
    segments.push({ type: 'text', content: text.slice(lastIdx) });
  }

  const renderTextBlock = (content: string, segIdx: number) => {
    const lines = content.split(/\r?\n/);
    const elements: React.ReactNode[] = [];
    let listItems: { ordered: boolean; items: React.ReactNode[] } | null = null;

    const flushList = (keySuffix: string) => {
      if (!listItems) return;
      if (listItems.ordered) {
        elements.push(
          <ol
            key={`ol-${segIdx}-${keySuffix}`}
            className="list-decimal pl-5 my-1.5 space-y-1 text-[#DCE5F0]"
          >
            {listItems.items}
          </ol>
        );
      } else {
        elements.push(
          <ul
            key={`ul-${segIdx}-${keySuffix}`}
            className="list-disc pl-5 my-1.5 space-y-1 text-[#DCE5F0]"
          >
            {listItems.items}
          </ul>
        );
      }
      listItems = null;
    };

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      const line = lines[lineIdx];
      const trimmed = line.trim();

      if (!trimmed) {
        flushList(`empty-${lineIdx}`);
        continue;
      }

      // GFM Markdown Table: header row + separator row (| --- | :---: | ---: |) + body rows
      if (
        trimmed.includes('|') &&
        lineIdx + 1 < lines.length &&
        isTableSeparatorLine(lines[lineIdx + 1])
      ) {
        flushList(`tbl-${lineIdx}`);
        const headers = splitTableRow(line);
        const alignments = parseTableAlignments(lines[lineIdx + 1]);
        const bodyRows: string[][] = [];
        let cursor = lineIdx + 2;
        while (cursor < lines.length) {
          const rowTrimmed = lines[cursor].trim();
          if (!rowTrimmed || !rowTrimmed.includes('|')) break;
          bodyRows.push(splitTableRow(lines[cursor]));
          cursor += 1;
        }
        const alignClass = (idx: number) => {
          const a = alignments[idx] || 'left';
          if (a === 'center') return 'text-center';
          if (a === 'right') return 'text-right';
          return 'text-left';
        };
        elements.push(
          <div
            key={`tbl-${segIdx}-${lineIdx}`}
            className="my-2 overflow-x-auto rounded border border-[#243046] bg-[#0A0E16]"
          >
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr className="bg-[#121826] border-b border-[#243046]">
                  {headers.map((cell, ci) => (
                    <th
                      key={`th-${ci}`}
                      className={`px-3 py-1.5 font-semibold text-[#E6EDF3] ${alignClass(ci)}`}
                    >
                      {renderInline(cell, `th-${segIdx}-${lineIdx}-${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, ri) => (
                  <tr
                    key={`tr-${ri}`}
                    className="border-b border-[#1A2233] last:border-b-0 odd:bg-[#0A0E16] even:bg-[#0E131E]"
                  >
                    {headers.map((_, ci) => (
                      <td
                        key={`td-${ri}-${ci}`}
                        className={`px-3 py-1.5 text-[#CBD5E1] align-top ${alignClass(ci)}`}
                      >
                        {renderInline(row[ci] ?? '', `td-${segIdx}-${lineIdx}-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        lineIdx = cursor - 1;
        continue;
      }

      const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
      if (ulMatch) {
        if (listItems && listItems.ordered) flushList(`switch-${lineIdx}`);
        if (!listItems) listItems = { ordered: false, items: [] };
        listItems.items.push(
          <li key={`li-${segIdx}-${lineIdx}`}>
            {renderInline(ulMatch[1], `li-${segIdx}-${lineIdx}`)}
          </li>
        );
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        if (listItems && !listItems.ordered) flushList(`switch-${lineIdx}`);
        if (!listItems) listItems = { ordered: true, items: [] };
        listItems.items.push(
          <li key={`oli-${segIdx}-${lineIdx}`}>
            {renderInline(olMatch[1], `oli-${segIdx}-${lineIdx}`)}
          </li>
        );
        continue;
      }

      flushList(`line-${lineIdx}`);

      if (/^---+$/.test(trimmed)) {
        elements.push(
          <hr key={`hr-${segIdx}-${lineIdx}`} className="my-2 border-[#263044]" />
        );
        continue;
      }

      const h3 = trimmed.match(/^###\s+(.+)$/);
      if (h3) {
        elements.push(
          <h4
            key={`h3-${segIdx}-${lineIdx}`}
            className="text-xs font-semibold text-white mt-2.5 mb-1"
          >
            {renderInline(h3[1], `h3-${segIdx}-${lineIdx}`)}
          </h4>
        );
        continue;
      }

      const h2 = trimmed.match(/^##\s+(.+)$/);
      if (h2) {
        elements.push(
          <h3
            key={`h2-${segIdx}-${lineIdx}`}
            className="text-[13px] font-semibold text-white mt-3 mb-1"
          >
            {renderInline(h2[1], `h2-${segIdx}-${lineIdx}`)}
          </h3>
        );
        continue;
      }

      const h1 = trimmed.match(/^#\s+(.+)$/);
      if (h1) {
        elements.push(
          <h2
            key={`h1-${segIdx}-${lineIdx}`}
            className="text-sm font-bold text-white mt-3 mb-1.5"
          >
            {renderInline(h1[1], `h1-${segIdx}-${lineIdx}`)}
          </h2>
        );
        continue;
      }

      const bq = trimmed.match(/^>\s?(.*)$/);
      if (bq) {
        elements.push(
          <blockquote
            key={`bq-${segIdx}-${lineIdx}`}
            className="my-1.5 pl-3 border-l-2 border-[#4CC2FF]/60 text-[#A8B5C8] italic"
          >
            {renderInline(bq[1], `bq-${segIdx}-${lineIdx}`)}
          </blockquote>
        );
        continue;
      }

      elements.push(
        <p key={`p-${segIdx}-${lineIdx}`} className="my-1 leading-relaxed text-[#DCE5F0]">
          {renderInline(line, `p-${segIdx}-${lineIdx}`)}
        </p>
      );
    }

    flushList('end');
    return elements;
  };

  return (
    <div className="space-y-1 text-xs leading-relaxed">
      {segments.map((seg, i) =>
        seg.type === 'code' ? (
          <CodeBlock key={`code-${i}`} lang={seg.lang || ''} code={seg.content} />
        ) : (
          <React.Fragment key={`txt-${i}`}>{renderTextBlock(seg.content, i)}</React.Fragment>
        )
      )}
    </div>
  );
};
