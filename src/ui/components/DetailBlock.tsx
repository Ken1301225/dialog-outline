import React, { useEffect, useRef, useState } from 'react';

interface DetailBlockProps {
  detail: string;
  onSave: (nextDetail: string) => void;
  onEditingChange?: (editing: boolean) => void;
}

export function DetailBlock({ detail, onSave, onEditingChange }: DetailBlockProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(detail);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setDraft(detail);
  }, [detail]);

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(draft.length, draft.length);
    }
  }, [editing]);

  const setEditingState = (next: boolean) => {
    setEditing(next);
    onEditingChange?.(next);
  };

  const commit = () => {
    const trimmed = draft.trim();
    setEditingState(false);
    if (trimmed !== detail) {
      onSave(trimmed);
    } else {
      setDraft(detail);
    }
  };

  if (editing) {
    return (
      <div className="item-detail-editor" onClick={(e) => e.stopPropagation()}>
        <textarea
          ref={textareaRef}
          className="detail-textarea"
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setDraft(detail);
              setEditingState(false);
            }
          }}
        />
        <div className="detail-editor-hint">
          <span>Ctrl+Enter or click outside to save · Esc to cancel</span>
          <button
            type="button"
            className="btn btn-ghost btn-tiny"
            onMouseDown={(e) => {
              e.preventDefault();
              setEditingState(false);
              onSave('');
            }}
          >
            Clear detail
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="item-detail-box"
      title="Double-click to edit details"
      onDoubleClick={(e) => {
        e.stopPropagation();
        setEditingState(true);
      }}
    >
      {detail}
    </div>
  );
}
