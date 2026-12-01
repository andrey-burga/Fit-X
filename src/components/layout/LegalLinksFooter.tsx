/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Discreet Legal & Contact Footer Strip
 * Used inside LoginView and the authenticated workspace layout.
 */

import React from 'react';
import { useApp } from '../../context/AppContext';

interface LegalLinksFooterProps {
  compact?: boolean;
  className?: string;
}

export const LegalLinksFooter: React.FC<LegalLinksFooterProps> = ({
  compact = false,
  className = '',
}) => {
  const { navigate } = useApp();

  return (
    <footer
      className={`border-t border-outline-variant/40 bg-surface-container-lowest/70 text-xs text-on-surface-variant ${
        compact ? 'py-4 px-4' : 'py-5 px-4 sm:px-6 lg:px-8'
      } ${className}`}
    >
      <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-[11px] sm:text-xs text-on-surface-variant">
          VigorCore · Jhony Andrey Burga Velasco · Colombia
        </p>

        <nav
          aria-label="Enlaces legales y contacto"
          className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] sm:text-xs font-medium"
        >
          <button
            type="button"
            onClick={() => navigate('privacidad')}
            className="hover:text-on-surface hover:underline underline-offset-4 transition-colors cursor-pointer"
          >
            Privacidad (Habeas Data)
          </button>
          <button
            type="button"
            onClick={() => navigate('terminos')}
            className="hover:text-on-surface hover:underline underline-offset-4 transition-colors cursor-pointer"
          >
            Términos y Condiciones
          </button>
          <button
            type="button"
            onClick={() => navigate('cookies')}
            className="hover:text-on-surface hover:underline underline-offset-4 transition-colors cursor-pointer"
          >
            Cookies
          </button>
          <button
            type="button"
            onClick={() => navigate('legal')}
            className="hover:text-on-surface hover:underline underline-offset-4 transition-colors cursor-pointer"
          >
            Aviso Legal
          </button>
          <a
            href="mailto:soporte@vigorcore.lat"
            className="text-primary hover:underline underline-offset-4 transition-colors"
          >
            Contacto
          </a>
        </nav>
      </div>
    </footer>
  );
};
