import React, { useEffect, useRef, useState } from 'react';

interface InlineEditProps {
  value: string;
  className?: string;
  onSave: (nextValue: string) => void;
  stopClickPropagation?: boolean;
  onEditingChange?: (editing: boolean) => void;
}

export function InlineEdit({
  value,
  className,
  onSave,
  stopClickPropagation = false,
  onEditingChange,
}: InlineEditProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  const setEditingState = (next: boolean) => {
    setEditing(next);
    onEditingChange?.(next);
  };

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commit = () => {
    const trimmed = draft.trim();
    setEditingState(false);
    if (trimmed && trimmed !== value) {
      onSave(trimmed);
    } else {
      setDraft(value);
    }
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="inline-edit-input"
        value={draft}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setDraft(value);
            setEditingState(false);
          }
        }}
      />
    );
  }

  return (
    <span
      className={className}
      title="Double-click to edit"
      onClick={(e) => {
        if (stopClickPropagation) {
          e.stopPropagation();
        }
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setEditingState(true);
      }}
    >
      {value}
    </span>
  );
}
