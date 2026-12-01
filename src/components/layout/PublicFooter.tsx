/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Reusable Public Footer Component
 * Displays consistent Spanish navigation links, legal compliance links, and copyright notice.
 */

import React from 'react';
import { NavigationPath } from '../../types';

interface PublicFooterProps {
  onNavigateSection: (sectionId: string) => void;
  onSignInAction: () => void;
  onNavigateLegal?: (path: Extract<NavigationPath, 'legal' | 'privacidad' | 'terminos' | 'cookies'>) => void;
  isAuthenticated: boolean;
}

export const PublicFooter: React.FC<PublicFooterProps> = ({
  onNavigateSection,
  onSignInAction,
  onNavigateLegal,
  isAuthenticated,
}) => {
  const handleLegalClick = (
    path: Extract<NavigationPath, 'legal' | 'privacidad' | 'terminos' | 'cookies'>
  ) => {
    if (onNavigateLegal) {
      onNavigateLegal(path);
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.hash = `#/${path}`;
    }
  };

  return (
    <footer className="border-t border-outline-variant/50 bg-surface-container-lowest py-10">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1">
            <span className="font-landing-display font-bold text-base tracking-tight text-on-background block">
              VigorCore
            </span>
            <p className="text-xs text-on-surface-variant">
              Espacio privado de entrenamiento de fuerza y nutrición estructurada.
            </p>
          </div>

          <nav
            aria-label="Navegación de pie de página"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-on-surface-variant"
          >
            <button
              type="button"
              onClick={() => onNavigateSection('modulos')}
              className="hover:text-on-background hover:underline underline-offset-4 transition-colors duration-150 cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Módulos
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('confianza')}
              className="hover:text-on-background hover:underline underline-offset-4 transition-colors duration-150 cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Modelo de acceso
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('como-funciona')}
              className="hover:text-on-background hover:underline underline-offset-4 transition-colors duration-150 cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Cómo funciona
            </button>
            <button
              type="button"
              onClick={onSignInAction}
              className="font-semibold text-primary hover:underline underline-offset-4 cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {isAuthenticated ? 'Abrir espacio privado' : 'Iniciar sesión'}
            </button>
          </nav>
        </div>

        <div className="pt-5 border-t border-outline-variant/40 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs text-on-surface-variant">
          <div className="space-y-0.5">
            <p className="font-medium text-on-background">
              © 2026 AWD S.A.S. — Todos los derechos reservados.
            </p>
            <p className="text-[11px]">
              VigorCore (app.vigorcore.lat) · Jhony Andrey Burga Velasco · Saravena, Arauca, Colombia
            </p>
          </div>

          <nav
            aria-label="Enlaces legales"
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-on-surface-variant"
          >
            <button
              type="button"
              onClick={() => handleLegalClick('privacidad')}
              className="hover:text-on-background hover:underline underline-offset-4 transition-colors cursor-pointer"
            >
              Privacidad (Habeas Data)
            </button>
            <button
              type="button"
              onClick={() => handleLegalClick('terminos')}
              className="hover:text-on-background hover:underline underline-offset-4 transition-colors cursor-pointer"
            >
              Términos y Condiciones
            </button>
            <button
              type="button"
              onClick={() => handleLegalClick('cookies')}
              className="hover:text-on-background hover:underline underline-offset-4 transition-colors cursor-pointer"
            >
              Cookies
            </button>
            <button
              type="button"
              onClick={() => handleLegalClick('legal')}
              className="hover:text-on-background hover:underline underline-offset-4 transition-colors cursor-pointer"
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
      </div>
    </footer>
  );
};
