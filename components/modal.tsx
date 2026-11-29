'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';

const openModalStack: string[] = [];

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: 'default' | 'sm';
  stacked?: boolean;
  children: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  size = 'default',
  stacked = false,
  children,
}: ModalProps) {
  const modalId = useId();
  const titleId = `${modalId}-title`;
  const [mounted, setMounted] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;

    openModalStack.push(modalId);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        openModalStack[openModalStack.length - 1] === modalId
      ) {
        event.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const index = openModalStack.lastIndexOf(modalId);
      if (index !== -1) {
        openModalStack.splice(index, 1);
      }
    };
  }, [open, modalId]);

  if (!mounted) {
    return null;
  }

  const widthClass = size === 'sm' ? 'max-w-sm' : 'max-w-lg';
  const zIndexClass = stacked ? 'z-[60]' : 'z-50';

  return createPortal(
    <AnimatePresence>
      {open ? (
        <div
          className={`fixed inset-0 ${zIndexClass} flex items-center justify-center overflow-y-auto p-4`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => onCloseRef.current()}
            aria-hidden="true"
          />

          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={`relative z-10 my-auto w-full ${widthClass} rounded-xl border border-slate-200 bg-white p-6 shadow-sm`}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2
                  id={titleId}
                  className="text-lg font-semibold tracking-tight text-slate-900"
                >
                  {title}
                </h2>
                {description ? (
                  <p className="mt-1 text-sm text-slate-600">{description}</p>
                ) : null}
              </div>

              <button
                type="button"
                onClick={() => onCloseRef.current()}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
                aria-label="Fechar janela"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5">{children}</div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body
  );
}
