import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Plus, Copy, QrCode, Share2, ArrowRight, AlertCircle, CheckCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation, Trans } from 'react-i18next';
import { Sport, Challenge } from '../../types';
import { ChallengeService, CreateChallengeData } from '../../services/challengeService';
import QRCode from 'react-qr-code';
import GoalSettingModal from './GoalSettingModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { getMainAppUrl } from '../../config/urls';
import { createLogger } from '../../lib/logger';

const log = createLogger('createChallenge');

const CreateChallenge: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    name: '',
    sports: [] as Sport[],
    duration: 7,
    isPrivate: false,
    goals: {} as Record<Sport, number>,
    creatorParticipantSharingAck: false,
  });
  const [createdChallenge, setCreatedChallenge] = useState<Challenge | null>(null);
  const [showQR, setShowQR] = useState(false);
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [selectedSport, setSelectedSport] = useState<Sport | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const sportOptions = [
    { id: Sport.RUNNING, name: t('sports.RUNNING'), icon: '🏃‍♂️', color: 'from-orange-400 to-red-500' },
    { id: Sport.CYCLING, name: t('sports.CYCLING'), icon: '🚴‍♂️', color: 'from-blue-400 to-blue-600' },
    { id: Sport.SWIMMING, name: t('sports.SWIMMING'), icon: '🏊‍♂️', color: 'from-teal-400 to-cyan-600' },
    { id: Sport.WALKING, name: t('sports.WALKING'), icon: '🚶‍♂️', color: 'from-green-400 to-green-600' },
    { id: Sport.HIKING, name: t('sports.HIKING'), icon: '🥾', color: 'from-amber-400 to-amber-600' },
    { id: Sport.WEIGHT_TRAINING, name: t('sports.WEIGHT_TRAINING'), icon: '💪', color: 'from-purple-400 to-purple-600' },
  ];

  const durationOptions = [
    { value: 3, label: t('createChallenge.duration3'), description: t('createChallenge.duration3Desc') },
    { value: 7, label: t('createChallenge.duration7'), description: t('createChallenge.duration7Desc') },
    { value: 14, label: t('createChallenge.duration14'), description: t('createChallenge.duration14Desc') },
    { value: 30, label: t('createChallenge.duration30'), description: t('createChallenge.duration30Desc') },
  ];

  const stepName = step === 1 ? t('createChallenge.step1') : step === 2 ? t('createChallenge.step2') : t('createChallenge.step3');

  const handleSportToggle = (sport: Sport) => {
    if (formData.sports.includes(sport)) {
      setFormData(prev => ({
        ...prev,
        sports: prev.sports.filter(s => s !== sport),
        goals: Object.fromEntries(
          Object.entries(prev.goals).filter(([s]) => s !== sport)
        ) as Record<Sport, number>,
      }));
    } else {
      setSelectedSport(sport);
      setShowGoalModal(true);
    }
  };

  const handleNext = () => {
    if (step === 1 && formData.name.trim() && formData.sports.length > 0) {
      setStep(2);
    }
  };

  const handleGoalsSet = (goals: Record<Sport, number>) => {
    setFormData(prev => ({
      ...prev,
      goals: { ...prev.goals, ...goals },
      sports: [...prev.sports, selectedSport!],
    }));
    setShowGoalModal(false);
    setSelectedSport(null);
  };

  const handleCreateChallenge = async () => {
    if (!user) {
      showToast('error', t('createChallenge.authRequired'), t('createChallenge.authRequiredMessage'));
      return;
    }

    const missingGoals = formData.sports.filter(sport => !formData.goals[sport]);
    if (missingGoals.length > 0) {
      showToast('error', t('createChallenge.missingGoals'), t('createChallenge.missingGoalsMessage'));
      return;
    }

    if (!formData.creatorParticipantSharingAck) {
      showToast('error', t('createChallenge.ackRequiredTitle'), t('createChallenge.ackRequiredMessage'));
      return;
    }

    setIsCreating(true);

    const challengeData: CreateChallengeData = {
      name: formData.name,
      sports: formData.sports,
      duration: formData.duration,
      isPrivate: formData.isPrivate,
      goals: formData.goals,
      creatorParticipantSharingAck: formData.creatorParticipantSharingAck,
    };

    try {
      const newChallenge = await ChallengeService.createChallenge(challengeData);
      setCreatedChallenge(newChallenge);
      showToast('success', t('createChallenge.challengeCreatedToast'), t('createChallenge.challengeCreatedToastMessage'));
      setStep(3);
    } catch (error) {
      log.error('create failed', error);
      showToast('error', t('createChallenge.creationFailed'), error instanceof Error ? error.message : t('createChallenge.creationFailedMessage'));
    } finally {
      setIsCreating(false);
    }
  };

  const copyShareLink = async () => {
    if (createdChallenge) {
      const shareUrl = `${getMainAppUrl()}/join/${createdChallenge.inviteCode}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('success', t('createChallenge.linkCopied'), t('createChallenge.linkCopiedMessage'));
      } catch (e) {
        log.error('clipboard write failed', e);
        showToast('error', t('createChallenge.copyFailed'), t('createChallenge.copyFailedMessage'));
      }
    }
  };

  const goToRace = () => {
    if (createdChallenge) {
      navigate(`/race/${createdChallenge.inviteCode}`);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 py-12 transition-colors">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8">
          <div className="flex items-center justify-center space-x-4">
            {[1, 2, 3].map((stepNumber) => (
              <div key={stepNumber} className="flex items-center">
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium ${
                    step >= stepNumber
                      ? 'bg-brand text-white'
                      : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                  }`}
                >
                  {stepNumber}
                </div>
                {stepNumber < 3 && (
                  <div
                    className={`w-12 h-0.5 mx-2 ${
                      step > stepNumber ? 'bg-brand' : 'bg-gray-200 dark:bg-gray-700'
                    }`}
                  />
                )}
              </div>
            ))}
          </div>
          <div className="text-center mt-4">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {t('createChallenge.stepLabel', { current: step, total: 3, name: stepName })}
            </p>
          </div>
        </div>

        <motion.div
          key={step}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-8 transition-colors"
        >
          {step === 1 && (
            <div>
              <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-6">{t('createChallenge.title')}</h2>

              <div className="mb-6">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
                  {t('createChallenge.nameLabel')}
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                  placeholder={t('createChallenge.namePlaceholder')}
                  className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg focus:ring-2 focus:ring-brand focus:border-transparent transition-colors"
                  maxLength={50}
                />
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  {t('createChallenge.nameCounter', { count: formData.name.length })}
                </p>
              </div>

              <div className="mb-8">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-4">
                  {t('createChallenge.selectSports')}
                </label>
                <div className="grid grid-cols-2 gap-4">
                  {sportOptions.map((sport) => (
                    <motion.button
                      key={sport.id}
                      onClick={() => handleSportToggle(sport.id)}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      className={`p-4 rounded-lg border-2 transition-all text-left ${
                        formData.sports.includes(sport.id)
                          ? 'border-brand bg-brand-faint dark:bg-brand/10 dark:border-brand'
                          : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                      }`}
                    >
                      <div className="flex items-center space-x-3">
                        <span className="text-2xl">{sport.icon}</span>
                        <div>
                          <p className="font-medium text-gray-900 dark:text-gray-100">{sport.name}</p>
                          {formData.goals[sport.id] && (
                            <p className="text-sm text-brand dark:text-brand-light">
                              {t('createChallenge.goalLine', {
                                goal: formData.goals[sport.id],
                                unit: sport.id === Sport.WEIGHT_TRAINING ? t('common.sessions') : t('common.km'),
                              })}
                            </p>
                          )}
                        </div>
                      </div>
                    </motion.button>
                  ))}
                </div>
                {formData.sports.length === 0 && (
                  <p className="text-sm text-gray-500 dark:text-gray-400 mt-3 text-center">
                    {t('createChallenge.selectAtLeastOne')}
                  </p>
                )}
              </div>

              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                transition={{ type: "spring", stiffness: 400, damping: 10 }}
                onClick={handleNext}
                disabled={!formData.name.trim() || formData.sports.length === 0}
                className="w-full bg-brand hover:bg-brand-hover disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-medium py-3 px-4 rounded-lg transition-colors flex items-center justify-center space-x-2 focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2"
              >
                <span>{t('common.continue')}</span>
                <ArrowRight className="w-4 h-4" />
              </motion.button>
            </div>
          )}

          {step === 2 && (
            <div>
              <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-6">{t('createChallenge.settingsTitle')}</h2>

              <div className="mb-6">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-4">
                  {t('createChallenge.durationLabel')}
                </label>
                <div className="grid grid-cols-2 gap-4">
                  {durationOptions.map((option) => (
                    <motion.button
                      key={option.value}
                      onClick={() => setFormData(prev => ({ ...prev, duration: option.value }))}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.98 }}
                      className={`p-4 rounded-lg border-2 transition-all text-left ${
                        formData.duration === option.value
                          ? 'border-brand bg-brand-faint dark:bg-brand/10 dark:border-brand'
                          : 'border-gray-200 hover:border-gray-300 dark:border-gray-600 dark:hover:border-gray-500 dark:bg-gray-800/40'
                      }`}
                    >
                      <p className="font-medium text-gray-900 dark:text-gray-100">{option.label}</p>
                      <p className="text-sm text-gray-600 dark:text-gray-400">{option.description}</p>
                    </motion.button>
                  ))}
                </div>
              </div>

              <div className="mb-8">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-4">
                  {t('createChallenge.privacyLabel')}
                </label>
                <div className="space-y-3">
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="privacy"
                      checked={!formData.isPrivate}
                      onChange={() => setFormData(prev => ({ ...prev, isPrivate: false }))}
                      className="w-4 h-4 text-brand focus:ring-brand"
                    />
                    <div className="ml-3">
                      <p className="font-medium text-gray-900 dark:text-gray-100">{t('createChallenge.publicChallenge')}</p>
                      <p className="text-sm text-gray-600 dark:text-gray-400">{t('createChallenge.publicDescription')}</p>
                    </div>
                  </label>
                  <label className="flex items-center">
                    <input
                      type="radio"
                      name="privacy"
                      checked={formData.isPrivate}
                      onChange={() => setFormData(prev => ({ ...prev, isPrivate: true }))}
                      className="w-4 h-4 text-brand focus:ring-brand"
                    />
                    <div className="ml-3">
                      <p className="font-medium text-gray-900 dark:text-gray-100">{t('createChallenge.privateChallenge')}</p>
                      <p className="text-sm text-gray-600 dark:text-gray-400">{t('createChallenge.privateDescription')}</p>
                    </div>
                  </label>
                </div>
              </div>

              {(() => {
                const missingGoals = formData.sports.filter(sport => !formData.goals[sport]);
                if (missingGoals.length > 0) {
                  const sportsList = missingGoals
                    .map(sport => sportOptions.find(s => s.id === sport)?.name || sport)
                    .join(', ');
                  return (
                    <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-lg dark:bg-amber-950/40 dark:border-amber-800/60">
                      <div className="flex items-center">
                        <AlertCircle className="w-5 h-5 text-amber-600 mr-2 dark:text-amber-400" />
                        <div>
                          <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                            {t('createChallenge.goalsRequired')}
                          </p>
                          <p className="text-sm text-amber-700 dark:text-amber-300">
                            {t('createChallenge.goalsRequiredHint', { sports: sportsList })}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                }
                return null;
              })()}

              <div className="mb-6 p-4 bg-gray-50 rounded-lg border border-gray-200 dark:bg-gray-800/50 dark:border-gray-600">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 rounded border-gray-300 text-brand focus:ring-brand dark:border-gray-500 dark:bg-gray-900"
                    checked={formData.creatorParticipantSharingAck}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, creatorParticipantSharingAck: e.target.checked }))
                    }
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-200 leading-relaxed">
                    <Trans
                      i18nKey="createChallenge.sharingAck"
                      components={{
                        strong: <strong />,
                        link: <a href="/privacy" className="text-brand dark:text-brand-light underline" />,
                      }}
                    />
                  </span>
                </label>
              </div>

              <div className="flex space-x-4">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  transition={{ type: "spring", stiffness: 400, damping: 10 }}
                  onClick={() => setStep(1)}
                  className="flex-1 bg-gray-200 hover:bg-gray-300 text-gray-700 font-medium py-3 px-4 rounded-lg transition-colors dark:bg-gray-700 dark:hover:bg-gray-600 dark:text-gray-100"
                >
                  {t('common.back')}
                </motion.button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  transition={{ type: "spring", stiffness: 400, damping: 10 }}
                  onClick={handleCreateChallenge}
                  disabled={isCreating || !formData.creatorParticipantSharingAck}
                  className="flex-1 bg-brand hover:bg-brand-hover disabled:bg-brand/60 disabled:cursor-not-allowed text-white font-medium py-3 px-4 rounded-lg transition-colors flex items-center justify-center space-x-2 focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2"
                >
                  {isCreating ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                      <span>{t('createChallenge.creating')}</span>
                    </>
                  ) : (
                    <>
                      <span>{t('createChallenge.createNow')}</span>
                      <Plus className="w-4 h-4" />
                    </>
                  )}
                </motion.button>
              </div>
            </div>
          )}

          {step === 3 && createdChallenge && (
            <div className="text-center">
              <div className="mb-6">
                <div className="w-16 h-16 bg-green-100 dark:bg-green-950/50 rounded-full flex items-center justify-center mx-auto mb-4">
                  <CheckCircle className="w-8 h-8 text-green-600 dark:text-green-400" />
                </div>
                <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('createChallenge.createdTitle')}</h2>
                <p className="text-gray-600 dark:text-gray-300">{t('createChallenge.createdSubtitle')}</p>
              </div>

              <div className="bg-gray-50 dark:bg-gray-800/60 dark:border dark:border-gray-600 rounded-lg p-6 mb-6 text-left">
                <h3 className="font-semibold text-gray-900 dark:text-white mb-3">{createdChallenge.name}</h3>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-gray-600 dark:text-gray-400">{t('createChallenge.sportsLabel')}</p>
                    <p className="font-medium text-gray-900 dark:text-gray-100">
                      {createdChallenge.sports?.map((s) => t(`sports.${s}` as const)).join(', ') || t('createChallenge.noSportsSelected')}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-600 dark:text-gray-400">{t('createChallenge.durationDetail')}</p>
                    <p className="font-medium text-gray-900 dark:text-gray-100">{createdChallenge.duration}</p>
                  </div>
                  <div>
                    <p className="text-gray-600 dark:text-gray-400">{t('createChallenge.privacyDetail')}</p>
                    <p className="font-medium text-gray-900 dark:text-gray-100">{createdChallenge.isPublic ? t('createChallenge.publicValue') : t('createChallenge.privateValue')}</p>
                  </div>
                  <div>
                    <p className="text-gray-600 dark:text-gray-400">{t('createChallenge.inviteCode')}</p>
                    <p className="font-medium font-mono text-gray-900 dark:text-gray-100">{createdChallenge.inviteCode}</p>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={copyShareLink}
                  className="w-full bg-blue-500 hover:bg-blue-600 text-white font-medium py-3 px-4 rounded-lg transition-colors flex items-center justify-center space-x-2"
                >
                  <Copy className="w-4 h-4" />
                  <span>{t('createChallenge.copyShareLink')}</span>
                </motion.button>

                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setShowQR(!showQR)}
                  className="w-full bg-purple-500 hover:bg-purple-600 text-white font-medium py-3 px-4 rounded-lg transition-colors flex items-center justify-center space-x-2"
                >
                  <QrCode className="w-4 h-4" />
                  <span>{showQR ? t('createChallenge.hideQR') : t('createChallenge.showQR')}</span>
                </motion.button>

                {showQR && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="bg-white p-6 rounded-lg border border-gray-200"
                  >
                    <QRCode
                      value={`${getMainAppUrl()}/join/${createdChallenge.inviteCode}`}
                      size={200}
                      className="mx-auto"
                    />
                  </motion.div>
                )}

                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={goToRace}
                  className="w-full bg-brand hover:bg-brand-hover text-white font-medium py-3 px-4 rounded-lg transition-colors flex items-center justify-center space-x-2 focus:outline-none focus:ring-2 focus:ring-brand focus:ring-offset-2"
                >
                  <Share2 className="w-4 h-4" />
                  <span>{t('createChallenge.goToChallenge')}</span>
                </motion.button>
              </div>
            </div>
          )}
        </motion.div>

        {showGoalModal && selectedSport && (
          <GoalSettingModal
            isOpen={showGoalModal}
            sports={[selectedSport]}
            onGoalsSet={handleGoalsSet}
            onClose={() => setShowGoalModal(false)}
          />
        )}
      </div>
    </div>
  );
};

export default CreateChallenge;
