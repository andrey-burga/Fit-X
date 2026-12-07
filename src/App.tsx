/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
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
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Public route for invitation acceptance
  if (currentPath === 'aceptar-invitacion') {
    return (
      <div className="min-h-screen bg-surface text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed">
        <AcceptInvitationView />
        <ToastNotification />
      </div>
    );
  }

  // 1. Fatal Auth Error or Failed Logout Lockdown: ProtectedRoute displays lockdown error UI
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

  // 2. Initializing state on /auth/callback or protected routes: ProtectedRoute displays the secure branded loader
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

  // 3. Public Legal Pages (/legal, /privacidad, /terminos, /cookies): Accessible without authentication
  if (isLegalPath(currentPath)) {
    return (
      <>
        <LegalView />
        <ToastNotification />
      </>
    );
  }

  // 4. Public Landing Page: Accessible immediately without an authenticated session
  if (currentPath === 'landing') {
    return (
      <>
        <LandingView />
        <InstallPwaBanner />
        <ToastNotification />
      </>
    );
  }

  // 4. Email Verification Gate: Prevent Firestore access until email is confirmed
  if (authStatus === 'email_verification_required') {
    return (
      <ProtectedRoute>
        <div />
      </ProtectedRoute>
    );
  }

  // 5. Unauthenticated: Full private layout is stripped; dedicated LoginView rendered
  if (
    authStatus === 'unauthenticated' ||
    !isAuthenticated ||
    currentPath === 'login' ||
    currentPath === 'registro' ||
    currentPath === 'recuperar-password'
  ) {
    return (
      <div className="min-h-screen bg-surface text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed">
        <LoginView />
        <InstallPwaBanner />
        <ToastNotification />
      </div>
    );
  }

  // 5. Onboarding Gate: If authenticated user has not completed onboarding or is currently at onboarding
  if (currentUser?.onboardingCompleted === false || currentPath === 'onboarding') {
    return (
      <ProtectedRoute>
        <div className="min-h-screen bg-surface text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed">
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

  // 3. Authenticated: Render full private shell
  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-surface flex text-on-surface antialiased font-body-md selection:bg-primary-fixed selection:text-on-primary-fixed">
        {/* Persistent / Mobile Responsive Sidebar */}
        <Sidebar />

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 md:pl-64 lg:pl-72 overflow-x-hidden">
          {/* Top Header */}
          <Header onOpenSearch={() => setIsSearchOpen(true)} />

          {/* View Content with padding for top fixed header + safe-area and mobile bottom nav */}
          <main className="flex-1 pt-[calc(3.5rem+env(safe-area-inset-top))] md:pt-[calc(4rem+env(safe-area-inset-top))] pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8">
            {renderActiveView()}
          </main>

          {/* Discreet Legal & Contact Footer */}
          <LegalLinksFooter className="pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-5" />
        </div>

        {/* Mobile Bottom Navigation (< md) */}
        <MobileBottomNav />

        {/* Global Modals & Drawers */}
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
    <AppProvider>
      <AppContent />
    </AppProvider>
  );
}
