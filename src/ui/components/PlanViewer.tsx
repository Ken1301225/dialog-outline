import React from 'react';
import type { ConfirmItem } from '../../shared/types.js';

interface PlanViewerProps {
  goalTitle: string;
  confirm: ConfirmItem;
  content: string | null;
  loading?: boolean;
  canUpdateContext: boolean;
  isAttached: boolean;
  onBack: () => void;
  onToggleAttach: () => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={key++} className="plan-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function renderMarkdownBlocks(markdown: string): React.ReactNode[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={key++} className="plan-code-block">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = renderInlineMarkdown(headingMatch[2]!);
      if (level === 1) {
        blocks.push(<h1 key={key++} className="plan-h1">{content}</h1>);
      } else if (level === 2) {
        blocks.push(<h2 key={key++} className="plan-h2">{content}</h2>);
      } else {
        blocks.push(<h3 key={key++} className="plan-h3">{content}</h3>);
      }
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? '').trim())) {
        const text = (lines[i] ?? '').trim().replace(/^[-*]\s+/, '');
        items.push(<li key={items.length}>{renderInlineMarkdown(text)}</li>);
        i += 1;
      }
      blocks.push(<ul key={key++} className="plan-list">{items}</ul>);
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: React.ReactNode[] = [];
      while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
        const text = (lines[i] ?? '').trim().replace(/^\d+\.\s+/, '');
        items.push(<li key={items.length}>{renderInlineMarkdown(text)}</li>);
        i += 1;
      }
      blocks.push(<ol key={key++} className="plan-list">{items}</ol>);
      continue;
    }

    const paraLines: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() !== '' &&
      !/^(#{1,3}\s+|[-*]\s+|\d+\.\s+|```)/.test((lines[i] ?? '').trim())
    ) {
      paraLines.push((lines[i] ?? '').trim());
      i += 1;
    }
    blocks.push(
      <p key={key++} className="plan-paragraph">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>,
    );
  }

  return blocks;
}

function displayPlanPath(planUri?: string): string | null {
  if (!planUri) return null;
  if (planUri.startsWith('file://')) {
    try {
      return decodeURIComponent(new URL(planUri).pathname);
    } catch {
      return planUri;
    }
  }
  return planUri;
}

export function PlanViewer({
  goalTitle,
  confirm,
  content: loadedContent,
  loading = false,
  canUpdateContext,
  isAttached,
  onBack,
  onToggleAttach,
}: PlanViewerProps) {
  const filePath = displayPlanPath(confirm.planUri);
  const content =
    loadedContent?.trim() ||
    confirm.planContent?.trim() ||
    confirm.planPreview?.trim() ||
    `# ${confirm.text}\n\nNo plan details recorded yet.`;

  return (
    <div className="plan-viewer">
      <div className="plan-viewer-bar">
        <button type="button" className="btn btn-ghost btn-tiny" onClick={onBack}>
          ← Back
        </button>
        <div className="plan-viewer-meta">
          <span className="plan-badge">PLAN</span>
          <span className="plan-viewer-goal" title={goalTitle}>
            {goalTitle}
          </span>
        </div>
        {canUpdateContext && (
          <button
            type="button"
            className={`icon-btn${isAttached ? ' active' : ''}`}
            title={isAttached ? 'Detach plan from next message' : 'Attach plan to next message'}
            aria-label="Attach plan to next message"
            onClick={onToggleAttach}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <path
                d="M11.5 4.8L6.2 10.1a1.75 1.75 0 1 1-2.5-2.5l5.8-5.8a3 3 0 1 1 4.2 4.2l-5.8 5.8a4.2 4.2 0 0 1-6-6L7 0.7"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
      </div>

      {filePath && (
        <div className="plan-viewer-path" title={filePath}>
          {filePath}
        </div>
      )}

      <div className="plan-viewer-body">
        {loading ? <p className="plan-paragraph">Loading plan…</p> : renderMarkdownBlocks(content)}
      </div>
    </div>
  );
}
