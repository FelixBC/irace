import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Bell, Shield, ExternalLink, LogOut, Settings, Languages, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { getStravaAuthUrl } from '../../services/stravaService';
import { API_BASE_URL } from '../../config/api';
import {
  isWebPushConfigured,
  enableWebPush,
  disableWebPush,
  sendTestPushNotification,
} from '../../lib/pushNotifications';
import { getSessionToken } from '../../lib/apiClient';
import { createLogger } from '../../lib/logger';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '../../i18n';

type PushUiState = 'unsupported' | 'denied' | 'off' | 'on';

const log = createLogger('settings');

const SettingsPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { user, logout, isConnectedToStrava, disconnectStrava, deleteAccount } = useAuth();
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [stravaActionError, setStravaActionError] = useState<string | null>(null);
  const [pushUiState, setPushUiState] = useState<PushUiState>('unsupported');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);

  useEffect(() => {
    const refreshPushUi = async () => {
      if (!isWebPushConfigured()) { setPushUiState('unsupported'); return; }
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
        setPushUiState('unsupported'); return;
      }
      if (Notification.permission === 'denied') { setPushUiState('denied'); return; }
      try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = await reg?.pushManager.getSubscription();
        setPushUiState(sub ? 'on' : 'off');
      } catch (pushRegistrationError) {
        log.warn('could not read push subscription state', pushRegistrationError);
        setPushUiState('off');
      }
    };
    void refreshPushUi();
  }, []);

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand" />
      </div>
    );
  }

  const currentLang = (i18n.resolvedLanguage ?? i18n.language ?? 'en').slice(0, 2) as SupportedLanguage;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 transition-colors">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center gap-3 mb-6">
          <Settings className="w-6 h-6 text-brand" />
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('settings.title')}</h1>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-4"
        >
          {/* Language */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center space-x-3 min-w-0">
                <Languages className="w-5 h-5 text-gray-600 dark:text-gray-400 shrink-0" />
                <div>
                  <p className="font-medium text-gray-900 dark:text-white">{t('settings.languageTitle')}</p>
                  <p className="text-sm text-gray-600 dark:text-gray-300">{t('settings.languageDescription')}</p>
                </div>
              </div>
              <select
                value={currentLang}
                onChange={(e) => void i18n.changeLanguage(e.target.value)}
                className="bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-gray-100 dark:[color-scheme:dark]"
              >
                {SUPPORTED_LANGUAGES.map((lng) => (
                  <option key={lng} value={lng}>
                    {lng === 'en' ? t('language.english') : t('language.spanish')}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Push Notifications */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center space-x-3 min-w-0">
                <Bell className="w-5 h-5 text-gray-600 dark:text-gray-400 shrink-0" />
                <div>
                  <p className="font-medium text-gray-900 dark:text-white">{t('settings.pushTitle')}</p>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    {pushUiState === 'unsupported' && t('settings.pushUnsupported')}
                    {pushUiState === 'denied' && t('settings.pushDenied')}
                    {(pushUiState === 'off' || pushUiState === 'on') && t('settings.pushDescription')}
                  </p>
                </div>
              </div>
              <label
                className={`relative inline-flex items-center shrink-0 ${
                  pushBusy || pushUiState === 'unsupported' || pushUiState === 'denied'
                    ? 'cursor-not-allowed opacity-60'
                    : 'cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only peer"
                  checked={pushUiState === 'on'}
                  disabled={pushBusy || pushUiState === 'unsupported' || pushUiState === 'denied'}
                  onChange={async (e) => {
                    const token = getSessionToken();
                    if (!token) { setPushMessage(t('settings.pushSignInRequired')); return; }
                    setPushBusy(true);
                    setPushMessage(null);
                    try {
                      if (e.target.checked) {
                        const perm = await Notification.requestPermission();
                        if (perm !== 'granted') {
                          setPushUiState('denied');
                          setPushMessage(t('settings.pushBlocked'));
                          return;
                        }
                        const ok = await enableWebPush(token, API_BASE_URL);
                        setPushUiState(ok ? 'on' : 'off');
                        if (!ok) {
                          setPushMessage(t('settings.pushSubscribeFailed'));
                        }
                      } else {
                        await disableWebPush(token, API_BASE_URL);
                        setPushUiState('off');
                      }
                    } catch (pushToggleError) {
                      log.error('push toggle failed', pushToggleError);
                      setPushMessage(t('settings.pushGenericError'));
                      setPushUiState('off');
                    } finally {
                      setPushBusy(false);
                    }
                  }}
                />
                <div
                  className={`w-11 h-6 rounded-full peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-brand/30 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all relative ${
                    pushUiState === 'on'
                      ? 'bg-brand after:translate-x-full after:border-white'
                      : 'bg-gray-200 dark:bg-gray-600'
                  }`}
                />
              </label>
            </div>
            {pushMessage && <p className="text-sm text-red-600">{pushMessage}</p>}
            {import.meta.env.DEV && isWebPushConfigured() && (
              <div className="flex flex-wrap gap-2 items-center">
                <span className="text-xs text-gray-500 dark:text-gray-400">{t('settings.devOnly')}</span>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.97 }}
                  disabled={pushBusy || pushUiState !== 'on'}
                  onClick={async () => {
                    const token = getSessionToken();
                    if (!token) return;
                    setPushBusy(true);
                    setPushMessage(null);
                    try {
                      const r = await sendTestPushNotification(token, API_BASE_URL);
                      if (!r.ok) setPushMessage(r.error || t('settings.pushTestFailed'));
                    } catch (testPushError) {
                      log.error('test push request failed', testPushError);
                      setPushMessage(t('settings.pushTestRequestFailed'));
                    } finally {
                      setPushBusy(false);
                    }
                  }}
                  className="text-xs px-3 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50"
                >
                  {t('settings.sendTestNotification')}
                </motion.button>
              </div>
            )}
          </div>

          {/* Privacy */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <Shield className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                <div>
                  <p className="font-medium text-gray-900 dark:text-white">{t('settings.privacyTitle')}</p>
                  <p className="text-sm text-gray-600 dark:text-gray-300">{t('settings.privacyDescription')}</p>
                </div>
              </div>
              <select className="bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 text-sm text-gray-900 dark:text-gray-100 dark:[color-scheme:dark]">
                <option>{t('settings.privacyPublic')}</option>
                <option>{t('settings.privacyFriendsOnly')}</option>
                <option>{t('settings.privacyPrivate')}</option>
              </select>
            </div>
          </div>

          {/* Strava Connection */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center space-x-3 min-w-0">
                <ExternalLink className="w-5 h-5 text-gray-600 dark:text-gray-400 shrink-0" />
                <div>
                  <p className="font-medium text-gray-900 dark:text-white">{t('settings.stravaTitle')}</p>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    {isConnectedToStrava ? t('settings.stravaConnected') : t('settings.stravaNotConnected')}
                  </p>
                </div>
              </div>
              {isConnectedToStrava ? (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 10 }}
                  disabled={isDisconnecting}
                  onClick={async () => {
                    setStravaActionError(null);
                    setIsDisconnecting(true);
                    try {
                      await disconnectStrava();
                    } catch (disconnectError) {
                      log.error('disconnect strava failed', disconnectError);
                      setStravaActionError(t('settings.disconnectFailed'));
                    } finally {
                      setIsDisconnecting(false);
                    }
                  }}
                  className="px-4 py-2 rounded-lg font-medium bg-red-600 hover:bg-red-700 text-white disabled:opacity-60 shrink-0"
                >
                  {isDisconnecting ? t('settings.disconnecting') : t('settings.disconnect')}
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 10 }}
                  onClick={() => {
                    setStravaActionError(null);
                    window.location.href = getStravaAuthUrl('/settings');
                  }}
                  className="focus:outline-none focus:ring-2 focus:ring-strava-orange focus:ring-offset-2 rounded-md shrink-0"
                  aria-label={t('header.connectWithStrava')}
                >
                  <img
                    src="/strava/btn_strava_connect_with_orange.svg"
                    alt={t('header.connectWithStrava')}
                    className="h-10 w-auto dark:hidden"
                  />
                  <img
                    src="/strava/btn_strava_connect_with_white.svg"
                    alt={t('header.connectWithStrava')}
                    className="h-10 w-auto hidden dark:block"
                  />
                </motion.button>
              )}
            </div>
            {isConnectedToStrava && (
              <p className="text-xs text-gray-500">
                {t('settings.manageInStrava')}{' '}
                <a
                  href="https://www.strava.com/settings/apps"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold underline text-strava-orange"
                >
                  {t('settings.stravaMyApps')}
                </a>
                .
              </p>
            )}
            {stravaActionError && <p className="text-sm text-red-600">{stravaActionError}</p>}
          </div>

          {/* Sign out */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-red-200 dark:border-red-900/50 p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <LogOut className="w-5 h-5 text-red-600" />
                <div>
                  <p className="font-medium text-red-900 dark:text-red-200">{t('settings.signOutTitle')}</p>
                  <p className="text-sm text-red-600 dark:text-red-400">{t('settings.signOutDescription')}</p>
                </div>
              </div>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 400, damping: 10 }}
                onClick={logout}
                className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg transition-colors"
              >
                {t('settings.signOut')}
              </motion.button>
            </div>
          </div>

          {/* Delete account */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-red-300 dark:border-red-900/70 p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start space-x-3">
                <Trash2 className="w-5 h-5 text-red-700 mt-0.5" />
                <div>
                  <p className="font-medium text-red-900 dark:text-red-200">{t('settings.deleteAccountTitle')}</p>
                  <p className="text-sm text-red-700 dark:text-red-300 mt-1">{t('settings.deleteAccountDescription')}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDeleteOpen(true);
                  setDeleteError(null);
                  setDeleteConfirmText('');
                }}
                className="shrink-0 bg-red-700 hover:bg-red-800 text-white px-4 py-2 rounded-lg transition-colors"
              >
                {t('settings.deleteAccountButton')}
              </button>
            </div>
          </div>
        </motion.div>
      </div>

      {deleteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => {
            if (!isDeleting) setDeleteOpen(false);
          }}
        >
          <div
            className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 max-w-md w-full p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              {t('settings.deleteAccountConfirmTitle')}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">
              {t('settings.deleteAccountConfirmBody')}
            </p>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">
              {t('settings.deleteAccountConfirmInput')}
            </label>
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              autoFocus
              disabled={isDeleting}
              className="w-full px-3 py-2 mb-4 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
            />
            {deleteError && <p className="text-sm text-red-600 mb-3">{deleteError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteOpen(false)}
                disabled={isDeleting}
                className="px-4 py-2 rounded-lg text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-60"
              >
                {t('settings.deleteAccountCancel')}
              </button>
              <button
                type="button"
                disabled={
                  isDeleting ||
                  deleteConfirmText.trim().toUpperCase() !== 'DELETE' &&
                    deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR'
                }
                onClick={async () => {
                  setIsDeleting(true);
                  setDeleteError(null);
                  try {
                    await deleteAccount();
                  } catch (deleteAccountError) {
                    log.error('delete account failed', deleteAccountError);
                    setDeleteError(t('settings.deleteAccountFailed'));
                    setIsDeleting(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 disabled:bg-red-300 disabled:cursor-not-allowed text-white"
              >
                {isDeleting ? t('settings.deleting') : t('settings.deleteAccountConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SettingsPage;
