import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ChallengeService } from '../../services/challengeService';
import { createLogger } from '../../lib/logger';

const log = createLogger('EditChallengeModal');

/**
 * Only the fields this form touches. Deliberately structural rather than the shared
 * `Challenge` type — the challenge list keeps its own shape, and coupling to either one
 * would force a conversion at the call site for no benefit.
 */
export interface EditableChallenge {
  id: string;
  name: string;
  description?: string;
  goal: number;
  goalUnit: string;
  endDate: Date | string;
  maxParticipants: number;
  isCreator?: boolean;
}

interface EditChallengeModalProps {
  challenge: EditableChallenge | null;
  onClose: () => void;
  onSaved: (challengeId: string, changes: Partial<EditableChallenge>) => void;
}

/** `<input type="date">` needs `yyyy-MM-dd`; anything else silently renders blank. */
function toDateInputValue(value: Date | string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

const EditChallengeModal: React.FC<EditChallengeModalProps> = ({ challenge, onClose, onSaved }) => {
  const { t } = useTranslation();
  const [name, setName] = useState(challenge?.name ?? '');
  const [description, setDescription] = useState(challenge?.description ?? '');
  const [goal, setGoal] = useState(String(challenge?.goal ?? ''));
  const [endDate, setEndDate] = useState(challenge ? toDateInputValue(challenge.endDate) : '');
  const [maxParticipants, setMaxParticipants] = useState(String(challenge?.maxParticipants ?? ''));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!challenge) return null;

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t('editChallenge.nameRequired'));
      return;
    }
    const goalNumber = Number(goal);
    if (!Number.isFinite(goalNumber) || goalNumber <= 0) {
      setError(t('editChallenge.goalInvalid'));
      return;
    }

    /* Send only what actually changed. A blanket update would rewrite fields the creator
       never touched, and would trip the server's participant-cap check on a value the
       form merely echoed back. */
    const changes: Parameters<typeof ChallengeService.updateChallenge>[1] = {};
    if (trimmedName !== challenge.name) changes.name = trimmedName;
    if (description.trim() !== (challenge.description ?? '')) changes.description = description.trim();
    if (goalNumber !== challenge.goal) changes.goal = goalNumber;
    if (endDate && endDate !== toDateInputValue(challenge.endDate)) {
      changes.endDate = new Date(`${endDate}T23:59:59.999Z`).toISOString();
    }
    const maxNumber = Number(maxParticipants);
    if (Number.isFinite(maxNumber) && maxNumber !== challenge.maxParticipants) {
      changes.maxParticipants = maxNumber;
    }

    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }

    setSaving(true);
    try {
      await ChallengeService.updateChallenge(challenge.id, changes);
      onSaved(challenge.id, {
        ...changes,
        ...(changes.endDate ? { endDate: new Date(changes.endDate) } : {}),
      });
      onClose();
    } catch (err) {
      log.error('challenge update failed', err);
      setError(err instanceof Error ? err.message : t('editChallenge.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const fieldClass =
    'w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 placeholder:text-gray-400 focus:ring-2 focus:ring-brand focus:border-transparent dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500 dark:[color-scheme:dark]';
  const labelClass = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        onClick={onClose}
        role="presentation"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          className="w-full max-w-md bg-white dark:bg-gray-900 rounded-xl shadow-xl max-h-[90vh] overflow-y-auto"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={t('editChallenge.title')}
        >
          <div className="flex items-center justify-between p-5 border-b border-gray-200 dark:border-gray-700">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">
              {t('editChallenge.title')}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="p-1 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSave} className="p-5 space-y-4">
            <div>
              <label className={labelClass} htmlFor="edit-name">
                {t('editChallenge.name')}
              </label>
              <input
                id="edit-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                className={fieldClass}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="edit-description">
                {t('editChallenge.description')}
              </label>
              <textarea
                id="edit-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={500}
                rows={3}
                className={fieldClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="edit-goal">
                  {t('editChallenge.goal', { unit: challenge.goalUnit })}
                </label>
                <input
                  id="edit-goal"
                  type="number"
                  min={1}
                  step="any"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  className={fieldClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="edit-max">
                  {t('editChallenge.maxParticipants')}
                </label>
                <input
                  id="edit-max"
                  type="number"
                  min={2}
                  max={100}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(e.target.value)}
                  className={fieldClass}
                />
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="edit-end">
                {t('editChallenge.endDate')}
              </label>
              <input
                id="edit-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className={fieldClass}
              />
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('editChallenge.goalChangeNote')}
            </p>

            {error && (
              <p className="text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 px-4 py-2 bg-brand hover:bg-brand-hover text-white rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {t('common.save')}
              </button>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default EditChallengeModal;
