/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ThemeProvider } from './context/ThemeContext';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { MobileSectionSwitcher } from './components/layout/MobileSectionSwitcher';
import { MobileMoreSheet } from './components/layout/MobileMoreSheet';
import { ProtectedRoute } from './components/layout/ProtectedRoute';
import { LegalLinksFooter } from './components/layout/LegalLinksFooter';
import { isLegalPath } from './types';
import { LoginView } from './views/LoginView';
import { LandingView } from './views/LandingView';
import { LegalView } from './views/LegalView';

// Views
import { NutritionalDashboardView } from './views/NutritionalDashboardView';
import { WeeklyMenuView } from './views/WeeklyMenuView';
import { DailyLogView } from './views/DailyLogView';
import { ShoppingListView } from './views/ShoppingListView';
import { GuideSettingsView } from './views/GuideSettingsView';
import { WorkoutRoutineView } from './views/WorkoutRoutineView';
import { WorkoutLogView } from './views/WorkoutLogView';
import { CardioHiitView } from './views/CardioHiitView';
import { TrainingProgressView } from './views/TrainingProgressView';
import { OnboardingView } from './views/OnboardingView';
import { AthleteProfileView } from './views/AthleteProfileView';
import { NutritionistPanelView } from './views/NutritionistPanelView';
import { AdminUsersView } from './views/AdminUsersView';
import { AcceptInvitationView } from './views/AcceptInvitationView';

// Modals
import { RegisterMealDrawer } from './components/modals/RegisterMealDrawer';
import { ToastNotification } from './components/modals/ToastNotification';
import { AuthModal } from './components/modals/AuthModal';
import { NotificationPanel } from './components/modals/NotificationPanel';
import { NotificationPreferencesModal } from './components/modals/NotificationPreferencesModal';
import { GlobalSearchModal } from './components/modals/GlobalSearchModal';
import { RecipeModal } from './components/modals/RecipeModal';
import { AssignRecipeModal } from './components/modals/AssignRecipeModal';
import { InstallPwaBanner } from './components/modals/InstallPwaBanner';

const AppContent: React.FC = () => {
  const { currentPath, authStatus, isAuthenticated, currentUser, currentUserRole } = useApp();
  const { hasBannerVisible } = useNetworkStatus();
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  if (currentPath === 'aceptar-invitacion') {
    return (
      <div className="min-h-screen bg-background text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed">
        <AcceptInvitationView />
        <ToastNotification />
      </div>
    );
  }

  if (authStatus === 'error') {
    return (
      <ProtectedRoute>
        <div />
      </ProtectedRoute>
    );
  }

  const isAuthCallbackPathname =
    typeof window !== 'undefined' &&
    window.location.pathname.replace(/\/+$/, '') === '/auth/callback';

  if (
    authStatus === 'initializing' &&
    (isAuthCallbackPathname ||
      (currentPath !== 'landing' && currentPath !== 'login' && !isLegalPath(currentPath)))
  ) {
    return (
      <ProtectedRoute>
        <div />
      </ProtectedRoute>
    );
  }

  if (isLegalPath(currentPath)) {
    return (
      <>
        <LegalView />
        <ToastNotification />
      </>
    );
  }

  if (currentPath === 'landing') {
    return (
      <>
        <LandingView />
        <InstallPwaBanner />
        <ToastNotification />
      </>
    );
  }

  if (authStatus === 'email_verification_required') {
    return (
      <ProtectedRoute>
        <div />
      </ProtectedRoute>
    );
  }

  if (
    authStatus === 'unauthenticated' ||
    !isAuthenticated ||
    currentPath === 'login' ||
    currentPath === 'registro' ||
    currentPath === 'recuperar-password'
  ) {
    return (
      <div className="min-h-screen bg-background text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed">
        <LoginView />
        <InstallPwaBanner />
        <ToastNotification />
      </div>
    );
  }

  if (currentUser?.onboardingCompleted === false || currentPath === 'onboarding') {
    return (
      <ProtectedRoute>
        <div className="min-h-screen bg-background text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed">
          <OnboardingView />
          <ToastNotification />
        </div>
      </ProtectedRoute>
    );
  }

  const renderActiveView = () => {
    switch (currentPath) {
      case 'perfil-atleta':
        return <AthleteProfileView />;
      case 'dashboard-nutricional':
        return <NutritionalDashboardView />;
      case 'menu-semanal':
        return <WeeklyMenuView />;
      case 'registro-diario':
        return <DailyLogView />;
      case 'lista-de-compras':
        return <ShoppingListView />;
      case 'guia-y-ajustes':
        return <GuideSettingsView />;
      case 'rutina-de-entrenamiento':
        return <WorkoutRoutineView />;
      case 'registro-de-entrenamiento':
        return <WorkoutLogView />;
      case 'cardio-y-hiit':
        return <CardioHiitView />;
      case 'progreso-del-entrenamiento':
        return <TrainingProgressView />;
      case 'panel-nutricionista':
        if (currentUserRole !== 'nutritionist') {
          return (
            <div className="p-space-xl text-center max-w-md mx-auto my-16">
              <span className="material-symbols-outlined text-5xl text-rose-500 mb-2">gpp_bad</span>
              <h2 className="text-xl font-bold">Acceso Denegado</h2>
              <p className="text-sm text-on-surface-variant mt-2">
                Esta sección está reservada exclusivamente para cuentas con rol de nutricionista.
              </p>
            </div>
          );
        }
        return <NutritionistPanelView />;
      case 'admin-usuarios':
        if (currentUserRole !== 'admin' && currentUserRole !== 'superadmin') {
          return (
            <div className="p-space-xl text-center max-w-md mx-auto my-16">
              <span className="material-symbols-outlined text-5xl text-rose-500 mb-2">gpp_bad</span>
              <h2 className="text-xl font-bold">Acceso Denegado</h2>
              <p className="text-sm text-on-surface-variant mt-2">
                Esta sección está reservada exclusivamente para personal administrativo con Custom Claims autorizados.
              </p>
            </div>
          );
        }
        return <AdminUsersView />;
      default:
        return <NutritionalDashboardView />;
    }
  };

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-background flex text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed transition-colors">
        <Sidebar />

        <div className="flex-1 flex flex-col min-w-0 md:pl-64 lg:pl-72 overflow-x-hidden">
          <Header onOpenSearch={() => setIsSearchOpen(true)} />

          <main
            className={`flex-1 pb-[calc(5.5rem+var(--sab))] md:pb-8 transition-[padding] duration-200 ${
              hasBannerVisible
                ? 'pt-[calc(6.75rem+var(--sat))] md:pt-[calc(6.85rem+var(--sat))]'
                : 'pt-[calc(4.15rem+var(--sat))] md:pt-[calc(4.25rem+var(--sat))]'
            }`}
          >
            <MobileSectionSwitcher />
            {renderActiveView()}
          </main>

          <LegalLinksFooter className="pb-[calc(5.5rem+var(--sab))] md:pb-5" />
        </div>

        <MobileBottomNav />
        <MobileMoreSheet />

        <RegisterMealDrawer />
        <AuthModal />
        <NotificationPanel />
        <NotificationPreferencesModal />
        <GlobalSearchModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
        <RecipeModal />
        <AssignRecipeModal />
        <InstallPwaBanner hasBottomNav />
        <ToastNotification />
      </div>
    </ProtectedRoute>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <AppProvider>
        <AppContent />
      </AppProvider>
    </ThemeProvider>
  );
}
