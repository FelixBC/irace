import React from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Languages } from 'lucide-react';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '../../i18n';

const LABELS: Record<SupportedLanguage, string> = { en: 'EN', es: 'ES' };
const FULL: Record<SupportedLanguage, string> = { en: 'English', es: 'Español' };

const LanguageToggle: React.FC = () => {
  const { i18n, t } = useTranslation();
  const current = (i18n.resolvedLanguage ?? i18n.language ?? 'en').slice(0, 2) as SupportedLanguage;
  const next: SupportedLanguage =
    SUPPORTED_LANGUAGES[(SUPPORTED_LANGUAGES.indexOf(current) + 1) % SUPPORTED_LANGUAGES.length] ?? 'en';

  return (
    <motion.button
      type="button"
      aria-label={t('language.switchTo', { language: FULL[next] })}
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.95 }}
      transition={{ type: 'spring', stiffness: 400, damping: 10 }}
      onClick={() => void i18n.changeLanguage(next)}
      className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2 dark:focus:ring-offset-gray-900"
    >
      <Languages className="w-4 h-4" aria-hidden="true" />
      <span className="tabular-nums">{LABELS[current]}</span>
    </motion.button>
  );
};

export default LanguageToggle;
