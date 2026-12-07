import React, { useEffect, useRef, useState } from 'react';

export interface MobileActionMenuItem {
  id: string;
  label: string;
  icon?: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'default' | 'primary' | 'danger';
}

interface MobileActionMenuProps {
  items: MobileActionMenuItem[];
  ariaLabel?: string;
  buttonLabel?: string;
  align?: 'left' | 'right';
  className?: string;
}

export const MobileActionMenu: React.FC<MobileActionMenuProps> = ({
  items,
  ariaLabel = 'Más acciones',
  buttonLabel,
  align = 'right',
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const visibleItems = items.filter(Boolean);
  if (visibleItems.length === 0) return null;

  return (
    <div ref={containerRef} className={`relative inline-flex shrink-0 ${className}`}>
      <button
        type="button"
        onClick={() => setIsOpen(prev => !prev)}
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        className="min-h-11 min-w-11 px-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface border border-surface-container inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer shrink-0"
      >
        <span className="material-symbols-outlined text-lg leading-none">more_horiz</span>
        {buttonLabel && <span>{buttonLabel}</span>}
      </button>

      {isOpen && (
        <div
          role="menu"
          className={`absolute top-full mt-1.5 z-40 min-w-[220px] max-w-[85vw] rounded-xl bg-surface-container-lowest border border-outline-variant/40 shadow-lg py-1.5 animate-in fade-in zoom-in-95 duration-100 ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          {visibleItems.map(item => {
            const toneClass =
              item.tone === 'danger'
                ? 'text-error hover:bg-error-container/30'
                : item.tone === 'primary'
                ? 'text-primary hover:bg-primary/10'
                : 'text-on-surface hover:bg-surface-container-low';

            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  if (item.disabled) return;
                  setIsOpen(false);
                  item.onClick();
                }}
                className={`w-full min-h-11 px-3.5 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${toneClass}`}
              >
                {item.icon && (
                  <span className="material-symbols-outlined text-base shrink-0">{item.icon}</span>
                )}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
