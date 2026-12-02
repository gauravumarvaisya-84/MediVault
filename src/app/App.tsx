import { lazy, Suspense, useCallback, useState } from 'react';
import { I18nProvider, useI18n } from '../core/i18n/I18nProvider';
import { ThemeProvider } from '../core/theme/ThemeProvider';
import { AuthProvider, useAuth } from '../modules/auth/AuthContext';
import { AppShell } from '../modules/home/AppShell';
import { SplashScreen } from '../modules/home/SplashScreen';
import { OnboardingFlow } from '../modules/onboarding/OnboardingFlow';
import { ErrorBoundary } from './ErrorBoundary';

const DoctorDashboard = lazy(() =>
  import('../modules/doctor/DoctorDashboard').then((m) => ({
    default: m.DoctorDashboard,
  }))
);
const AdminDashboard = lazy(() =>
  import('../modules/admin/AdminDashboard').then((m) => ({
    default: m.AdminDashboard,
  }))
);

function RouteLoadingFallback() {
  const { t } = useI18n();
  return (
    <main className="mv-page" aria-busy="true">
      <div className="mv-container">
        <div className="mv-card-tint">{t('app.name')}...</div>
      </div>
    </main>
  );
}

function AppRootRouter({ skipSplash = false }: { skipSplash?: boolean }) {
  const { session } = useAuth();
  const [showSplash, setShowSplash] = useState(!skipSplash);
  const handleSplashFinish = useCallback(() => setShowSplash(false), []);

  if (showSplash) {
    return <SplashScreen onFinish={handleSplashFinish} />;
  }

  if (!session) {
    return <OnboardingFlow />;
  }

  if (session.role === 'admin' || session.role === 'doctor') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        {session.role === 'admin' ? <AdminDashboard /> : <DoctorDashboard />}
      </Suspense>
    );
  }

  return <AppShell />;
}

export function App({ skipSplash = false }: { skipSplash?: boolean }) {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <AuthProvider>
            <AppRootRouter skipSplash={skipSplash} />
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
