import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { MessageSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ChallengeService } from '../../services/challengeService';
import { useAuth } from '../../context/AuthContext';

type Preset = { key: string; text: string };
type Taunt = {
  id: string;
  presetKey: string;
  text: string;
  createdAt: string;
  user: { id: string; name: string | null; image: string | null };
};

export const TauntsPanel: React.FC<{ inviteCode: string; pollMs?: number }> = ({
  inviteCode,
  pollMs = 20000,
}) => {
  const { t } = useTranslation();
  const { isConnectedToStrava } = useAuth();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [taunts, setTaunts] = useState<Taunt[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const canSend = useMemo(() => isConnectedToStrava, [isConnectedToStrava]);

  const load = useCallback(async () => {
    try {
      const data = await ChallengeService.getTaunts(inviteCode, 20);
      setPresets(Array.isArray(data.presets) ? data.presets : []);
      setTaunts(Array.isArray(data.taunts) ? data.taunts : []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('race.taunts.loadFailed'));
    } finally {
      setIsLoading(false);
    }
  }, [inviteCode, t]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await load();
      if (cancelled) return;
    })();
    const id = window.setInterval(() => {
      load().catch(() => {});
    }, pollMs);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [inviteCode, pollMs, load]);

  const send = async (presetKey: string) => {
    try {
      setIsSending(true);
      setError(null);
      await ChallengeService.sendTaunt(inviteCode, presetKey);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('race.taunts.sendFailed'));
    } finally {
      setIsSending(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6"
    >
      <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2 flex items-center">
        <MessageSquare className="w-5 h-5 text-gray-700 dark:text-gray-300 mr-2" />
        {t('race.taunts.title')}
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
        {t('race.taunts.subtitle')}
      </p>

      {error && (
        <div className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 dark:border-red-900/60 rounded-lg px-3 py-2 mb-4">
          {error}
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        {presets.map((p) => (
          <button
            key={p.key}
            disabled={!canSend || isSending}
            onClick={() => send(p.key)}
            className="text-sm px-3 py-1.5 rounded-full border border-gray-200 dark:border-gray-600 text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {p.text}
          </button>
        ))}
        {presets.length === 0 && !isLoading && (
          <span className="text-sm text-gray-500 dark:text-gray-400">{t('race.taunts.noPresets')}</span>
        )}
      </div>

      <div className="space-y-2 max-h-64 overflow-auto pr-1">
        {isLoading ? (
          <div className="text-sm text-gray-500 dark:text-gray-400">{t('common.loading')}</div>
        ) : taunts.length === 0 ? (
          <div className="text-sm text-gray-500 dark:text-gray-400 italic">{t('race.taunts.noTaunts')}</div>
        ) : (
          taunts.map((taunt) => (
            <div key={taunt.id} className="flex items-start space-x-3 p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800">
              <img
                src={
                  taunt.user.image ||
                  `https://ui-avatars.com/api/?name=${encodeURIComponent(taunt.user.name || t('common.user'))}&size=64&background=111827&color=fff`
                }
                alt={taunt.user.name || t('common.user')}
                className="w-8 h-8 rounded-full object-cover"
              />
              <div className="min-w-0">
                <div className="text-sm">
                  <span className="font-medium text-gray-900 dark:text-white">{taunt.user.name || t('common.user')}</span>{' '}
                  <span className="text-gray-700 dark:text-gray-300">{taunt.text}</span>
                </div>
                <div className="text-xs text-gray-400 dark:text-gray-500">
                  {new Date(taunt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </motion.div>
  );
};

export default TauntsPanel;

