import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation, Trans } from 'react-i18next';

const TermsOfService: React.FC = () => {
  const { t } = useTranslation();

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 py-12 px-4 transition-colors">
      <div className="max-w-3xl mx-auto prose prose-gray">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">{t('legal.terms.title')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-8">{t('legal.lastUpdated')}</p>

        <p className="text-gray-700 dark:text-gray-300 mb-4">
          <Trans
            i18nKey="legal.terms.intro"
            components={{
              link1: <a href="https://www.strava.com/legal/api" className="text-orange-600 dark:text-orange-400 underline" target="_blank" rel="noreferrer" />,
              link2: <a href="https://www.strava.com/legal/terms" className="text-orange-600 dark:text-orange-400 underline" target="_blank" rel="noreferrer" />,
              link3: <a href="https://www.strava.com/legal/privacy" className="text-orange-600 dark:text-orange-400 underline" target="_blank" rel="noreferrer" />,
            }}
          />
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.terms.service')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          {t('legal.terms.serviceBody')}
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.terms.stravaConnection')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          <Trans
            i18nKey="legal.terms.stravaConnectionBody"
            components={{
              strong: <strong />,
              link: <Link to="/privacy" className="text-orange-600 dark:text-orange-400 underline" />,
            }}
          />
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.terms.acceptableUse')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          {t('legal.terms.acceptableUseBody')}
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.terms.disclaimer')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          {t('legal.terms.disclaimerBody')}
        </p>

        <p className="mt-10">
          <Link to="/" className="text-orange-600 dark:text-orange-400 font-medium">
            {t('legal.backToHome')}
          </Link>
        </p>
      </div>
    </div>
  );
};

export default TermsOfService;
