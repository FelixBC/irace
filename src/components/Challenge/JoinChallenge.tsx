import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Users, Trophy, Clock, Target, AlertCircle, CheckCircle } from 'lucide-react';
import { useTranslation, Trans } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { ChallengeService } from '../../services/challengeService';
import { Challenge } from '../../types';
import { CHALLENGE_DATA_CONSENT_VERSION } from '../../config/consent';
import { createLogger } from '../../lib/logger';
import { getStravaAuthUrl } from '../../services/stravaService';

const log = createLogger('joinChallenge');

const JoinChallenge: React.FC = () => {
  const { t } = useTranslation();
  const { inviteCode } = useParams<{ inviteCode: string }>();
  const { user, isConnectedToStrava } = useAuth();
  const navigate = useNavigate();
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [peerSharingConsent, setPeerSharingConsent] = useState(false);

  const loadChallenge = useCallback(async () => {
    if (!inviteCode) return;
    try {
      setIsLoading(true);
      const challengeData = await ChallengeService.getChallengeByInviteCode(inviteCode);
      setChallenge(challengeData);
      if (!challengeData) {
        setError(t('joinChallenge.notFoundMessage'));
      } else {
        setError(null);
      }
    } catch (err) {
      log.error('load challenge failed', err);
      setError(t('joinChallenge.notFoundMessage'));
    } finally {
      setIsLoading(false);
    }
  }, [inviteCode, t]);

  useEffect(() => {
    void loadChallenge();
  }, [loadChallenge]);

  const handleJoinChallenge = async () => {
    if (!user || !challenge) return;
    if (!peerSharingConsent) return;

    try {
      setIsJoining(true);
      setError(null);

      await ChallengeService.joinChallenge(challenge.id, {
        challengeDataConsentAccepted: peerSharingConsent,
        challengeDataConsentVersion: CHALLENGE_DATA_CONSENT_VERSION,
      });

      setSuccess(true);

      setTimeout(() => {
        navigate(`/race/${challenge.inviteCode}`);
      }, 2000);
    } catch (err) {
      log.error('join failed', err);
      setError(err instanceof Error ? err.message : t('joinChallenge.joinFailed'));
    } finally {
      setIsJoining(false);
    }
  };

  const isAlreadyJoined =
    !!user &&
    !!challenge &&
    Array.isArray(challenge.participants) &&
    challenge.participants.some((p) => p.user?.id === user.id);

  const handleJoinWithStrava = () => {
    if (!peerSharingConsent) return;
    const returnPath = inviteCode ? `/join/${inviteCode}` : undefined;
    window.location.href = getStravaAuthUrl(returnPath);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto mb-4" />
          <p className="text-gray-600 dark:text-gray-300">{t('joinChallenge.loading')}</p>
        </div>
      </div>
    );
  }

  if (error && !challenge) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center px-4">
        <div className="text-center">
          <AlertCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('joinChallenge.notFound')}</h1>
          <p className="text-gray-600 dark:text-gray-300 mb-6">{error}</p>
          <button
            onClick={() => navigate('/')}
            className="bg-brand hover:bg-brand-hover text-white px-6 py-2 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2"
          >
            {t('joinChallenge.goHome')}
          </button>
        </div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center px-4">
        <div className="text-center">
          <CheckCircle className="w-16 h-16 text-green-500 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('joinChallenge.joinedTitle')}</h1>
          <p className="text-gray-600 dark:text-gray-300 mb-6">{t('joinChallenge.joinedMessage')}</p>
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand mx-auto" />
        </div>
      </div>
    );
  }

  if (!challenge) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center px-4">
        <div className="text-center">
          <AlertCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('joinChallenge.notFound')}</h1>
          <p className="text-gray-600 dark:text-gray-300 mb-6">{error || t('joinChallenge.notFoundMessage')}</p>
          <button
            onClick={() => navigate('/')}
            className="bg-brand hover:bg-brand-hover text-white px-6 py-2 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2"
          >
            {t('joinChallenge.goHome')}
          </button>
        </div>
      </div>
    );
  }

  const sportConfig = {
    RUNNING: { icon: '🏃', color: 'text-orange-600' },
    CYCLING: { icon: '🚴', color: 'text-blue-600' },
    SWIMMING: { icon: '🏊', color: 'text-teal-600' },
    WALKING: { icon: '🚶', color: 'text-green-600' },
    HIKING: { icon: '🥾', color: 'text-amber-600' },
    WEIGHT_TRAINING: { icon: '💪', color: 'text-purple-600' },
    YOGA: { icon: '🧘', color: 'text-indigo-600' },
  };

  const participantsCount = Array.isArray(challenge.participants)
    ? challenge.participants.length
    : (challenge.participants as unknown as number) ?? 0;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 py-12 transition-colors">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="bg-white dark:bg-gray-900 rounded-2xl shadow-xl overflow-hidden border border-gray-200 dark:border-gray-700"
        >
          <div className="bg-gradient-to-r from-brand-dark to-brand px-8 py-12 text-center">
            <h1 className="text-3xl font-bold text-white mb-2">{challenge.name}</h1>
            <p className="text-blue-100 text-lg">{challenge.description}</p>
            <div className="mt-4 flex items-center justify-center space-x-4 text-blue-100">
              <div className="flex items-center">
                <Users className="w-4 h-4 mr-1" />
                <span>{t('joinChallenge.participants', { count: participantsCount })}</span>
              </div>
              <div className="flex items-center">
                <Clock className="w-4 h-4 mr-1" />
                <span>{challenge.duration}</span>
              </div>
            </div>
          </div>

          <div className="p-8">
            <div className="mb-8">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">{t('joinChallenge.sports')}</h3>
              <div className="flex flex-wrap gap-3">
                {challenge.sports.map((sport, index) => (
                  <div
                    key={index}
                    className="flex items-center space-x-2 bg-gray-100 dark:bg-gray-800 px-4 py-2 rounded-lg"
                  >
                    <span className="text-xl" aria-hidden="true">{sportConfig[sport]?.icon}</span>
                    <span className={`font-medium ${sportConfig[sport]?.color}`}>
                      {t(`sports.${sport}` as const)}
                    </span>
                    {challenge.sportGoals && challenge.sportGoals[sport] && (
                      <span className="text-sm text-gray-600 dark:text-gray-400">
                        ({challenge.sportGoals[sport]}{challenge.goalUnit})
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="mb-8">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">{t('joinChallenge.details')}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center space-x-3 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg">
                  <Target className="w-5 h-5 text-brand" />
                  <div>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{t('joinChallenge.goal')}</p>
                    <p className="font-semibold text-gray-900 dark:text-white">
                      {challenge.goal} {challenge.goalUnit}
                    </p>
                  </div>
                </div>
                <div className="flex items-center space-x-3 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg">
                  <Trophy className="w-5 h-5 text-brand" />
                  <div>
                    <p className="text-sm text-gray-600 dark:text-gray-400">{t('joinChallenge.type')}</p>
                    <p className="font-semibold text-gray-900 dark:text-white">{challenge.challengeType}</p>
                  </div>
                </div>
              </div>
            </div>

            <div>
              {error && (
                <div className="mb-4 p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg">
                  <p className="text-red-700 dark:text-red-300">{error}</p>
                </div>
              )}

              <div className="mb-6 p-6 bg-gray-50 dark:bg-gray-800/60 rounded-lg border border-gray-200 dark:border-gray-600 text-left">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2 text-center">
                  {t('joinChallenge.joinThisChallenge')}
                </h3>
                <p className="text-gray-700 dark:text-gray-200 mb-4 text-sm leading-relaxed">
                  <Trans
                    i18nKey="joinChallenge.consentText"
                    components={{ strong: <strong /> }}
                  />
                </p>
                <label className="flex items-start gap-3 cursor-pointer mb-4">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 rounded border-gray-300 text-brand focus:ring-brand dark:border-gray-500 dark:bg-gray-900"
                    checked={peerSharingConsent}
                    onChange={(e) => setPeerSharingConsent(e.target.checked)}
                  />
                  <span className="text-sm text-gray-800 dark:text-gray-200">
                    <Trans
                      i18nKey="joinChallenge.consentAgreement"
                      components={{ link: <a href="/privacy" className="text-brand dark:text-brand-light underline" /> }}
                    />
                  </span>
                </label>

                <div className="text-center space-y-3">
                  {user && isConnectedToStrava ? (
                    <button
                      type="button"
                      onClick={() => void handleJoinChallenge()}
                      disabled={isJoining || !peerSharingConsent || !!isAlreadyJoined}
                      className="bg-brand hover:bg-brand-hover disabled:bg-gray-300 disabled:cursor-not-allowed text-white px-8 py-3 rounded-lg font-medium transition-colors w-full sm:w-auto focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2"
                    >
                      {isJoining ? t('joinChallenge.joining') : isAlreadyJoined ? t('joinChallenge.alreadyJoined') : t('joinChallenge.joinNow')}
                    </button>
                  ) : (
                    <div className="flex flex-col items-center gap-2">
                      <button
                        type="button"
                        onClick={handleJoinWithStrava}
                        disabled={isJoining || !peerSharingConsent}
                        className="disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-strava-orange focus:ring-offset-2 rounded-md"
                        aria-label={t('joinChallenge.connectAndJoinAria')}
                      >
                        <img
                          src="/strava/btn_strava_connect_with_orange.svg"
                          alt={t('header.connectWithStrava')}
                          className="h-12 w-auto"
                        />
                      </button>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{t('joinChallenge.andJoin')}</p>
                    </div>
                  )}
                </div>
              </div>

              <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
                {t('joinChallenge.trademark')}
              </p>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
};

export default JoinChallenge;
