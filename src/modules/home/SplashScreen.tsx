import { useEffect } from 'react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { BrandLogo } from '../../shared/components/BrandLogo';

interface SplashScreenProps {
  onFinish: () => void;
  durationMs?: number;
}

/**
 * Fast, lightweight Splash Screen showing the color-updated MediVault emblem
 * and tagline without delaying the user.
 */
export function SplashScreen({ onFinish, durationMs = 300 }: SplashScreenProps) {
  const { t } = useI18n();

  useEffect(() => {
    const timer = window.setTimeout(onFinish, durationMs);
    return () => window.clearTimeout(timer);
  }, [onFinish, durationMs]);

  return (
    <main className="mv-splash" aria-label={t('app.name')}>
      <BrandLogo size={84} alt={t('app.name')} />
      <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>{t('app.name')}</h1>
      <p style={{ margin: 0, fontSize: '1rem', color: '#E8F3EE' }}>{t('app.tagline')}</p>
    </main>
  );
}
