import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation, Trans } from 'react-i18next';

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || 'support@example.com';

const PrivacyPolicy: React.FC = () => {
  const { t } = useTranslation();

  const stravaApiLink = (
    <a
      href="https://www.strava.com/legal/api"
      className="text-orange-600 dark:text-orange-400 underline"
      target="_blank"
      rel="noreferrer"
    />
  );

  const stravaAppsLink = (
    <a
      href="https://www.strava.com/settings/apps"
      className="text-orange-600 dark:text-orange-400 underline"
      target="_blank"
      rel="noreferrer"
    />
  );

  const emailLink = (
    <a className="text-orange-600 dark:text-orange-400" href={`mailto:${SUPPORT_EMAIL}`}>
      {SUPPORT_EMAIL}
    </a>
  );

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 py-12 px-4 transition-colors">
      <div className="max-w-3xl mx-auto prose prose-gray">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">{t('legal.privacy.title')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-8">{t('legal.lastUpdated')}</p>

        <p className="text-gray-700 dark:text-gray-300 mb-4">
          <Trans
            i18nKey="legal.privacy.intro"
            components={{ link: stravaApiLink }}
          />
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.privacy.whatWeCollect')}</h2>
        <ul className="list-disc pl-6 text-gray-700 dark:text-gray-300 space-y-2">
          <li><Trans i18nKey="legal.privacy.collectAccount" components={{ strong: <strong /> }} /></li>
          <li><Trans i18nKey="legal.privacy.collectChallenge" components={{ strong: <strong /> }} /></li>
          <li><Trans i18nKey="legal.privacy.collectUsage" components={{ strong: <strong /> }} /></li>
        </ul>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.privacy.howWeUse')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          <Trans i18nKey="legal.privacy.howWeUseBody" components={{ strong: <strong /> }} />
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.privacy.sharing')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          <Trans i18nKey="legal.privacy.sharingBody" components={{ strong: <strong /> }} />
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.privacy.disconnecting')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          <Trans
            i18nKey="legal.privacy.disconnectingBody"
            components={{ strong: <strong />, link: stravaAppsLink }}
          />
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.privacy.retention')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          <Trans
            i18nKey="legal.privacy.retentionBody"
            components={{ strong: <strong />, email: emailLink }}
          />
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.privacy.security')}</h2>
        <p className="text-gray-700 dark:text-gray-300 mb-4">
          {t('legal.privacy.securityBody')}
        </p>

        <h2 className="text-xl font-semibold mt-8 mb-2 dark:text-white">{t('legal.privacy.contact')}</h2>
        <p className="text-gray-700 dark:text-gray-300">
          <Trans i18nKey="legal.privacy.contactBody" components={{ email: emailLink }} />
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

export default PrivacyPolicy;
