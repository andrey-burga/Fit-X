import React, { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

interface InstallPwaBannerProps {
  hasBottomNav?: boolean;
}

const DISMISS_STORAGE_KEY = 'vigorcore_pwa_install_dismissed_v1';

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    window.localStorage.setItem(DISMISS_STORAGE_KEY, '1');
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

function checkIsIosDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  return (
    /iphone|ipad|ipod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)
  );
}

export const InstallPwaBanner: React.FC<InstallPwaBannerProps> = ({
  hasBottomNav = false,
}) => {
  const [isStandalone, setIsStandalone] = useState<boolean>(() => checkIsStandalone());
  const [isDismissed, setIsDismissed] = useState<boolean>(() => readDismissed());
  const [isIos] = useState<boolean>(() => checkIsIosDevice());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayChange = () => {
      setIsStandalone(checkIsStandalone());
    };

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    mediaQuery.addEventListener('change', handleDisplayChange);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      mediaQuery.removeEventListener('change', handleDisplayChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  if (isStandalone || isDismissed) {
    return null;
  }

  const showAndroidDesktopPrompt = deferredPrompt !== null;
  const showIosGuide = !showAndroidDesktopPrompt && isIos;

  if (!showAndroidDesktopPrompt && !showIosGuide) {
    return null;
  }

  const handleDismiss = () => {
    writeDismissed();
    setIsDismissed(true);
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt || isInstalling) return;
    setIsInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsStandalone(true);
      }
      setDeferredPrompt(null);
    } catch {
      setDeferredPrompt(null);
    } finally {
      setIsInstalling(false);
    }
  };

  const bottomPositionClass = hasBottomNav
    ? 'bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-5'
    : 'bottom-[calc(1rem+env(safe-area-inset-bottom))] md:bottom-5';

  return (
    <aside
      aria-label="Instalar aplicación VigorCore"
      className={`fixed inset-x-3 md:inset-x-auto md:right-5 md:w-[390px] z-30 ${bottomPositionClass} animate-in fade-in slide-in-from-bottom-2 duration-200`}
    >
      <div className="bg-surface-container-lowest/95 backdrop-blur-xl border border-surface-container rounded-2xl shadow-xl px-3.5 py-3 flex items-center gap-3">
        <img
          src="/icons/icon-192.png"
          alt="VigorCore"
          width={40}
          height={40}
          className="w-10 h-10 rounded-xl shrink-0 border border-surface-container"
        />

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-on-surface leading-tight truncate">
            Instalar VigorCore
          </p>
          {showAndroidDesktopPrompt ? (
            <p className="text-xs text-on-surface-variant leading-snug mt-0.5">
              Acceso directo en pantalla completa sin barra del navegador.
            </p>
          ) : (
            <p className="text-xs text-on-surface-variant leading-snug mt-0.5 flex flex-wrap items-center gap-x-1">
              <span>1. Toca</span>
              <span className="inline-flex items-center gap-0.5 font-semibold text-on-surface">
                <span className="material-symbols-outlined text-[15px] leading-none">ios_share</span>
                Compartir
              </span>
              <span>y 2.</span>
              <span className="font-semibold text-on-surface">«Añadir a pantalla de inicio»</span>
            </p>
          )}
        </div>

        {showAndroidDesktopPrompt && (
          <button
            type="button"
            onClick={handleInstallClick}
            disabled={isInstalling}
            className="min-h-[40px] px-3.5 rounded-xl bg-primary text-on-primary hover:bg-primary-container text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60"
          >
            {isInstalling ? 'Abriendo...' : 'Instalar App'}
          </button>
        )}

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Cerrar aviso de instalación"
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low transition-colors shrink-0 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[18px]">close</span>
        </button>
      </div>
    </aside>
  );
};
