import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

export type CommandAction = {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  run: () => void;
};

/* ─── Liquid Glass Command Menu (Ctrl+K / Cmd+K) ─── */
export function CommandMenu({
  open,
  actions,
  onClose,
}: {
  open: boolean;
  actions: CommandAction[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(a => a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q));
  }, [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx(i => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx(i => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault();
        const act = filtered[activeIdx];
        onClose();
        act.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, activeIdx, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Command menu"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="cmd-palette spatial-glass-card">
        <div className="cmd-search-row">
          <Search size={17} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => { setQuery(e.target.value); setActiveIdx(0); }}
            placeholder="Jump to view, add spend, toggle theme…"
            aria-label="Search commands"
          />
          <kbd className="kbd-pill">Esc</kbd>
        </div>
        <div className="cmd-list" role="listbox">
          {filtered.map((action, idx) => (
            <button
              key={action.id}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              className={`cmd-item ${idx === activeIdx ? 'active' : ''}`}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => { onClose(); action.run(); }}
            >
              <div>
                <span className="cmd-label">{action.label}</span>
                <span className="cmd-group">{action.group}</span>
              </div>
              {action.shortcut && <kbd className="kbd-pill">{action.shortcut}</kbd>}
            </button>
          ))}
          {!filtered.length && <p className="field-hint" style={{ padding: '16px 12px', textAlign: 'center' }}>No matching commands.</p>}
        </div>
      </div>
    </div>
  );
}

/* ─── Shimmer Skeleton Loader + Blurry Chart Placeholder ─── */
export function DashboardSkeleton() {
  return (
    <div className="skeleton-wrap" role="status" aria-label="Loading your data">
      <div className="skeleton-strip">
        <div className="skeleton-pill shimmer" />
        <div className="skeleton-pill shimmer" />
        <div className="skeleton-pill shimmer" />
      </div>
      <div className="skeleton-grid">
        <div className="skeleton-card shimmer" />
        <div className="skeleton-card shimmer" />
        <div className="skeleton-card shimmer" />
      </div>
      <div className="skeleton-chart-blur shimmer" />
      <div className="skeleton-rows">
        <div className="skeleton-row shimmer" />
        <div className="skeleton-row shimmer" />
        <div className="skeleton-row shimmer" />
      </div>
    </div>
  );
}

/* ─── Swipe-to-Dismiss Toast (supports Undo + smooth pointer drag) ─── */
export function SwipeableToast({
  message,
  kind = 'success',
  actionLabel,
  onAction,
  onDismiss,
}: {
  message: string;
  kind?: 'success' | 'error';
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}) {
  const startX = useRef<number | null>(null);
  const [dx, setDx] = useState(0);

  return (
    <div
      className={`${kind === 'error' ? 'error-banner' : 'success-banner'} swipe-toast`}
      role={kind === 'error' ? 'alert' : 'status'}
      style={{
        transform: `translate3d(${dx}px, 0, 0)`,
        opacity: Math.max(0.25, 1 - Math.abs(dx) / 220),
        touchAction: 'pan-y',
      }}
      onPointerDown={e => { startX.current = e.clientX; }}
      onPointerMove={e => {
        if (startX.current !== null) setDx(e.clientX - startX.current);
      }}
      onPointerUp={() => {
        if (Math.abs(dx) > 95) onDismiss();
        else setDx(0);
        startX.current = null;
      }}
      onPointerCancel={() => { setDx(0); startX.current = null; }}
    >
      <span>{message}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {actionLabel && onAction && (
          <button type="button" className="kbd-pill toast-action" onClick={onAction}>{actionLabel}</button>
        )}
        <button type="button" className="icon-dismiss" aria-label="Dismiss" onClick={onDismiss}><X size={14} /></button>
      </div>
    </div>
  );
}

/* ─── Amazon Safe Triangle Helper (for diagonal cursor sweeps into submenus) ─── */
export function isPointInTriangle(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(hasNeg && hasPos);
}
