import React, { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import { Share2, RefreshCw, Users, Clock, AlertCircle, Trophy } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import RaceTrack from './RaceTrack';
import ActivityFeed from './ActivityFeed';
import Leaderboard from './Leaderboard';
import TauntsPanel from './TauntsPanel';
import { Challenge, RaceTrack as RaceTrackType, Sport, ParticipantProgress, User, Activity, ChallengeType, ChallengeStatus, ChallengeParticipant } from '../../types';
import { ChallengeService } from '../../services/challengeService';
import { fetchRecentStravaActivities, type RecentStravaPayload } from '../../services/stravaProxy';
import { useAuth } from '../../context/AuthContext';
import { differenceInMinutes, format } from 'date-fns';
import { getMainAppUrl } from '../../config/urls';
import { createLogger } from '../../lib/logger';

const log = createLogger('raceView');

const DEMO_ROUTE_ID = 'demo-challenge';

/** Shortest gap between unprompted syncs of the same challenge. */
const AUTO_SYNC_THROTTLE_MS = 5 * 60 * 1000;
const DEMO_PARTICIPANT_COUNT = 3;

function isDemoChallengeId(id: string | undefined): boolean {
  return id != null && id.toLowerCase() === DEMO_ROUTE_ID;
}

function asDate(d: Date | string): Date {
  return d instanceof Date ? d : new Date(d);
}

/** API JSON uses date strings; coerce before compare so past end dates never show negative minutes. */
function getChallengeTimeDisplay(challenge: Challenge): { ended: boolean; countdown: string } {
  if (challenge.status === ChallengeStatus.COMPLETED) {
    return { ended: true, countdown: '' };
  }
  const end = asDate(challenge.endDate);
  if (Number.isNaN(end.getTime())) {
    return { ended: true, countdown: '' };
  }
  const totalMinutes = differenceInMinutes(end, new Date());
  if (totalMinutes <= 0) {
    return { ended: true, countdown: '' };
  }
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  let countdown: string;
  if (days > 0) countdown = `${days}d ${hours}h`;
  else if (hours > 0) countdown = `${hours}h ${minutes}m`;
  else countdown = `${minutes}m`;
  return { ended: false, countdown };
}

function demoAvatar(name: string): string {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&size=80&background=2563EB&color=fff`;
}

/** Sample feed for /race/demo-challenge — single viewer persona, R1 compliant. */
function getDemoActivityFeed(): { activities: Activity[]; user: User } {
  const now = Date.now();
  const user: User = { id: 'demo-viewer', name: 'Alex (Demo)', image: demoAvatar('Alex') };
  const activities: Activity[] = [
    {
      id: 'demo-act-1',
      stravaActivityId: '0',
      userId: 'demo-viewer',
      sport: Sport.RUNNING,
      distance: 8.2,
      duration: 2400,
      unit: 'km',
      date: new Date(now - 36 * 3600000),
      synced: false,
    },
    {
      id: 'demo-act-2',
      stravaActivityId: '0',
      userId: 'demo-viewer',
      sport: Sport.CYCLING,
      distance: 14.0,
      duration: 2700,
      unit: 'km',
      date: new Date(now - 60 * 3600000),
      synced: false,
    },
  ];
  return { activities, user };
}

function buildDemoChallenge(demoName: string): Challenge {
  const end = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  return {
    id: DEMO_ROUTE_ID,
    name: demoName,
    description: 'A demo fitness challenge with running and cycling',
    sports: [Sport.RUNNING, Sport.CYCLING],
    challengeType: ChallengeType.DISTANCE,
    goal: 50,
    goalUnit: 'km',
    sportGoals: {
      [Sport.RUNNING]: 30,
      [Sport.CYCLING]: 20,
      [Sport.SWIMMING]: 0,
      [Sport.WALKING]: 0,
      [Sport.HIKING]: 0,
      [Sport.YOGA]: 0,
      [Sport.WEIGHT_TRAINING]: 0,
    },
    duration: '30 days',
    startDate: new Date(),
    endDate: end,
    isPublic: true,
    inviteCode: 'DEMO123',
    maxParticipants: 10,
    status: ChallengeStatus.ACTIVE,
    creatorId: 'demo-user',
  };
}

function buildDemoRaceTracks(ch: Challenge): RaceTrackType[] {
  const demoBySport: Partial<Record<Sport, { name: string; id: string; km: number }[]>> = {
    [Sport.RUNNING]: [
      { id: 'demo-user-1', name: 'Alex', km: 18 },
      { id: 'demo-user-2', name: 'Jordan', km: 12 },
      { id: 'demo-user-3', name: 'Sam', km: 22 },
    ],
    [Sport.CYCLING]: [
      { id: 'demo-user-1', name: 'Alex', km: 14 },
      { id: 'demo-user-2', name: 'Jordan', km: 9 },
      { id: 'demo-user-3', name: 'Sam', km: 17 },
    ],
  };

  return ch.sports.map((sport) => {
    const goalKm = ch.sportGoals?.[sport] || ch.goal || 1;
    const rows = demoBySport[sport] || [
      { id: 'demo-a', name: 'Runner A', km: 10 },
      { id: 'demo-b', name: 'Runner B', km: 6 },
      { id: 'demo-c', name: 'Runner C', km: 12 },
    ];
    const demoParticipants: ParticipantProgress[] = rows.map((row) => {
      const pct = Math.min(100, (row.km / goalKm) * 100);
      return {
        user: {
          id: row.id,
          name: row.name,
          image: demoAvatar(row.name),
        },
        distance: row.km,
        percentage: pct,
        dailyProgress: [],
      };
    });

    const leaderRow = demoParticipants.reduce(
      (best, cur) => (cur.distance > best.distance ? cur : best),
      demoParticipants[0]
    );

    return {
      sport,
      participants: demoParticipants,
      maxDistance: goalKm,
      leader: leaderRow?.user ?? null,
    };
  });
}

function pickPerSportKm(p: ChallengeParticipant, sport: Sport): number | null {
  const raw = p.progress;
  if (raw && typeof raw === 'object') {
    const sportProgressValue = raw[sport];
    if (typeof sportProgressValue === 'number' && Number.isFinite(sportProgressValue)) return sportProgressValue;
  }
  return null;
}

function selfStravaKmForSport(activities: Activity[], sport: Sport, challengeStart: Date): number {
  return activities
    .filter((a) => a.sport === sport && new Date(a.date) >= challengeStart)
    .reduce((s, a) => s + a.distance, 0);
}

/**
 * One track per sport: everyone who joined (`challenge.participants`) appears on each lane.
 * Distances come from server `progress[sport]` or `distance` (aggregate). For the logged-in user
 * only, optional Strava activities refine per-sport km until everyone’s data is server-driven.
 */
function buildRealRaceTracks(
  ch: Challenge,
  selfUserId: string | undefined,
  selfActivities: Activity[] | undefined
): RaceTrackType[] {
  const start = asDate(ch.startDate);
  const rows: ChallengeParticipant[] = Array.isArray(ch.participants) ? ch.participants : [];

  return ch.sports.map((sport) => {
    const sportGoal = ch.sportGoals?.[sport] || ch.goal || 100;

    const participantProgress: ParticipantProgress[] = rows.map((p) => {
      const perSport = pickPerSportKm(p, sport);
      let km: number;
      if (perSport != null) {
        km = perSport;
      } else if (selfUserId && p.user.id === selfUserId && selfActivities?.length) {
        km = selfStravaKmForSport(selfActivities, sport, start);
      } else {
        km = p.distance ?? 0;
      }

      const pct = sportGoal > 0 ? Math.min(100, (km / sportGoal) * 100) : 0;
      return {
        user: p.user,
        distance: km,
        percentage: pct,
        dailyProgress: [],
      };
    });

    participantProgress.sort((a, b) => b.distance - a.distance);
    const leader = participantProgress.length > 0 ? participantProgress[0].user : null;

    return {
      sport,
      participants: participantProgress,
      maxDistance: sportGoal,
      leader,
    };
  });
}

const RaceView: React.FC = () => {
  const { t } = useTranslation();
  const { inviteCode } = useParams<{ inviteCode: string }>();
  const { user, isConnectedToStrava } = useAuth();
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [raceTracks, setRaceTracks] = useState<RaceTrackType[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [stravaData, setStravaData] = useState<RecentStravaPayload | null>(null);
  const [isLoadingStrava, setIsLoadingStrava] = useState(false);
  const [stravaError, setStravaError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [syncedCount, setSyncedCount] = useState<number | null>(null);
  const challengeRef = useRef<Challenge | null>(null);
  challengeRef.current = challenge;

  const loadStravaData = useCallback(async (ch: Challenge) => {
    if (!inviteCode || isDemoChallengeId(inviteCode)) return;

    setIsLoadingStrava(true);
    setStravaError(null);

    try {
      const data = await fetchRecentStravaActivities(2);
      setStravaData(data);
      setRaceTracks(buildRealRaceTracks(ch, user?.id, data.activities));
    } catch (error) {
      log.error('Strava data load failed', error);
      setStravaError(error instanceof Error ? error.message : t('race.loadingStrava'));
    } finally {
      setIsLoadingStrava(false);
    }
  }, [inviteCode, user?.id, t]);

  // Demo: apply challenge + tracks before paint. Real routes: clear stale demo state here too (same frame).
  useLayoutEffect(() => {
    if (!inviteCode) return;
    setStravaData(null);
    if (isDemoChallengeId(inviteCode)) {
      const dc = buildDemoChallenge(t('race.demoChallengeName'));
      setChallenge(dc);
      setRaceTracks(buildDemoRaceTracks(dc));
    } else {
      setChallenge(null);
      setRaceTracks([]);
    }
  }, [inviteCode, t]);

  useEffect(() => {
    if (!inviteCode || isDemoChallengeId(inviteCode)) return;
    const loadRealChallenge = async () => {
      try {
        const realChallenge = await ChallengeService.getChallengeByInviteCode(inviteCode);
        if (realChallenge) {
          setChallenge(realChallenge);
        } else {
          log.error('challenge not found', inviteCode);
          setChallenge(null);
        }
      } catch (error) {
        log.error('load challenge failed', error);
        setChallenge(null);
      }
    };
    void loadRealChallenge();
  }, [inviteCode]);

  // Participant-only tracks (also when Strava is off — avoids overwriting Strava-refined self km).
  useEffect(() => {
    if (!inviteCode || isDemoChallengeId(inviteCode) || !challenge) return;
    if (isConnectedToStrava) return;
    setRaceTracks(buildRealRaceTracks(challenge, user?.id, undefined));
  }, [inviteCode, challenge, user?.id, isConnectedToStrava]);

  // Strava path: depend on `challenge?.id` only so changes to other properties don't re-trigger a fetch loop.
  useEffect(() => {
    if (!inviteCode || isDemoChallengeId(inviteCode) || !challenge?.id) return;
    if (!isConnectedToStrava) return;
    const ch = challengeRef.current;
    if (!ch) return;
    void loadStravaData(ch);
  }, [inviteCode, challenge?.id, isConnectedToStrava, loadStravaData]);

  /* Backfill without waiting for the athlete to press Refresh.
     The webhook only reports activities recorded after you joined, so someone who joins a
     challenge already in progress lands on a leaderboard showing them at zero — which
     reads as "this app is broken", not "sync pending". Throttled per challenge because
     Strava allows 600 requests per 15 minutes and a full sync is a chain of them; the
     marker is deliberately sessionStorage, matching where the session lives, so a new tab
     re-syncs rather than trusting a stale timestamp from another day. */
  useEffect(() => {
    if (!inviteCode || isDemoChallengeId(inviteCode) || !challenge?.id) return;
    if (!isConnectedToStrava || !user?.id) return;

    const marker = `irace.autosync.${challenge.id}`;
    const last = Number(sessionStorage.getItem(marker) ?? 0);
    if (Date.now() - last < AUTO_SYNC_THROTTLE_MS) return;
    sessionStorage.setItem(marker, String(Date.now()));

    let cancelled = false;
    void (async () => {
      try {
        const progress = await ChallengeService.syncStravaActivitiesFull(challenge.id);
        if (cancelled || progress.totalSynced === 0) return;
        const refreshed = await ChallengeService.getChallengeByInviteCode(inviteCode);
        if (cancelled || !refreshed) return;
        setChallenge(refreshed);
      } catch (error) {
        /* Quiet on purpose: this runs unprompted, so a failure should not throw an error
           banner over a leaderboard that is otherwise fine. Refresh reports failures. */
        log.error('auto-sync failed', error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [inviteCode, challenge?.id, isConnectedToStrava, user?.id]);

  const generateDemoRaceTracks = (source?: Challenge | null) => {
    const ch = source ?? challenge;
    if (!ch) return;
    setRaceTracks(buildDemoRaceTracks(ch));
  };

  const finishers = useMemo((): ChallengeParticipant[] => {
    const list = challenge?.participants;
    if (!Array.isArray(list)) return [];
    return [...list]
      .filter((p) => typeof p.finishPosition === 'number')
      .sort((a, b) => (a.finishPosition ?? 0) - (b.finishPosition ?? 0));
  }, [challenge]);

  const hasResults = finishers.length > 0 || challenge?.status === ChallengeStatus.COMPLETED;

  const totalParticipants = useMemo(() => {
    if (isDemoChallengeId(inviteCode)) return DEMO_PARTICIPANT_COUNT;

    const n = challenge?.participants?.length;
    if (typeof n === 'number' && n > 0) return n;

    if (raceTracks.length === 0) return 0;
    const ids = new Set<string>();
    for (const track of raceTracks) {
      for (const p of track.participants) ids.add(p.user.id);
    }
    return ids.size;
  }, [inviteCode, challenge?.participants, raceTracks]);

  const handleRefresh = async () => {
    setIsRefreshing(true);

    try {
      if (isDemoChallengeId(inviteCode)) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        generateDemoRaceTracks(challenge);
        return;
      }

      if (!inviteCode) return;

      let ch = (await ChallengeService.getChallengeByInviteCode(inviteCode)) ?? challenge;
      if (!ch) return;

      if (isConnectedToStrava) {
        /* Pull activities into Participation.currentDistance first. The webhook only
           covers activities recorded *after* joining, so without this a member who
           joined mid-challenge — or connected Strava late — would sit at zero. */
        setSyncedCount(null);
        try {
          const progress = await ChallengeService.syncStravaActivitiesFull(ch.id, (p) =>
            setSyncedCount(p.totalSynced)
          );
          setSyncedCount(progress.totalSynced);
          /* Re-read so the freshly incremented distances are what we render. */
          ch = (await ChallengeService.getChallengeByInviteCode(inviteCode)) ?? ch;
        } catch (error) {
          log.error('strava sync failed', error);
          setStravaError(t('race.syncFailed'));
        }
      }

      setChallenge(ch);

      if (isConnectedToStrava) {
        await loadStravaData(ch);
      } else {
        setRaceTracks(buildRealRaceTracks(ch, user?.id, undefined));
      }
    } catch (e) {
      log.error('challenge refresh failed', e);
    } finally {
      setIsRefreshing(false);
    }
  };

  const copyShareLink = async () => {
    if (!challenge?.inviteCode) {
      log.error('share link unavailable: missing invite code');
      return;
    }

    try {
      const shareUrl = `${getMainAppUrl()}/join/${challenge.inviteCode}`;
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch (error) {
      log.error('clipboard write failed', error);
      const shareUrl = `${getMainAppUrl()}/join/${challenge.inviteCode}`;
      alert(t('race.shareLink', { url: shareUrl }));
    }
  };

  const isDemo = isDemoChallengeId(inviteCode);
  const demoFeed = useMemo(() => (isDemo ? getDemoActivityFeed() : null), [isDemo]);
  const feedActivities = demoFeed?.activities ?? stravaData?.activities ?? [];
  const feedUser: User | null = demoFeed?.user ?? stravaData?.user ?? null;

  if (!challenge) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto mb-4"></div>
          <p className="text-gray-600 dark:text-gray-300">{t('common.loadingChallenge')}</p>
        </div>
      </div>
    );
  }

  const timeDisplay = getChallengeTimeDisplay(challenge);
  const startDate = asDate(challenge.startDate);
  const endDate = asDate(challenge.endDate);

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      {/* Hero Section — iRace brand blue, not Strava orange */}
      <div className="bg-gradient-to-r from-brand-dark to-brand text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="text-center">
            <motion.h1
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-4xl font-bold mb-4"
            >
              {challenge.name}
              {isDemo && (
                <span className="block text-lg font-normal text-blue-200 mt-2">
                  {t('race.demoChallengeBadge')}
                </span>
              )}
            </motion.h1>
            <div className="flex flex-wrap justify-center items-center gap-6 text-lg">
              <div className="flex items-center space-x-2">
                <Users className="w-5 h-5" />
                <span>{t('race.participants', { count: totalParticipants })}</span>
              </div>
              <div className="flex items-center space-x-2">
                <Clock className="w-5 h-5" />
                <span>
                  {timeDisplay.ended ? t('race.challengeEnded') : t('race.remaining', { countdown: timeDisplay.countdown })}
                </span>
              </div>
              <div className="flex items-center space-x-2">
                <span>📅</span>
                <span>{format(startDate, 'MMM d')} - {format(endDate, 'MMM d')}</span>
              </div>
            </div>
          </div>

          {/* Challenge Mode Status */}
          {isDemo ? (
            <div className="flex justify-center mt-6">
              <div className="bg-white/20 backdrop-blur rounded-lg px-4 py-2">
                <div className="flex items-center space-x-2 text-blue-200">
                  <span>🎮</span>
                  <span>{t('race.demoMode')}</span>
                </div>
              </div>
            </div>
          ) : (
            isConnectedToStrava && (
              <div className="flex justify-center mt-6">
                <div className="bg-white/20 backdrop-blur rounded-lg px-4 py-2">
                  {isRefreshing ? (
                    <div className="flex items-center space-x-2 text-white">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>
                        {syncedCount === null
                          ? t('race.syncing')
                          : t('race.syncedActivities', { count: syncedCount })}
                      </span>
                    </div>
                  ) : isLoadingStrava ? (
                    <div className="flex items-center space-x-2 text-white">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>{t('race.loadingStrava')}</span>
                    </div>
                  ) : stravaError ? (
                    <div className="flex items-center space-x-2 text-red-200">
                      <AlertCircle className="w-4 h-4" />
                      <span>{t('race.errorPrefix', { message: stravaError })}</span>
                    </div>
                  ) : stravaData ? (
                    <div className="flex items-center space-x-2 text-white">
                      <span>✅</span>
                      <span>{t('race.connectedToStravaSync', { date: format(stravaData.lastSync, 'MMM d, h:mm a') })}</span>
                      <span className="text-xs text-white/80 ml-2">{t('race.showingLast2Days')}</span>
                    </div>
                  ) : (
                    <div className="flex items-center space-x-2 text-white">
                      <span>🔗</span>
                      <span>{t('race.connectedToStrava')}</span>
                    </div>
                  )}
                </div>
              </div>
            )
          )}

          {/* Action Buttons */}
          <div className="flex justify-center space-x-4 mt-8">
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              transition={{ type: "spring", stiffness: 400, damping: 10 }}
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="flex items-center space-x-2 bg-white/20 hover:bg-white/30 backdrop-blur px-4 py-2 rounded-lg transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{t('race.refresh')}</span>
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              transition={{ type: "spring", stiffness: 400, damping: 10 }}
              onClick={copyShareLink}
              className={`flex items-center space-x-2 backdrop-blur px-4 py-2 rounded-lg transition-colors ${
                shareCopied 
                  ? 'bg-green-500/80 text-white' 
                  : 'bg-white/20 hover:bg-white/30'
              }`}
            >
              {shareCopied ? (
                <>
                  <span className="w-4 h-4">✓</span>
                  <span>{t('race.copied')}</span>
                </>
              ) : (
                <>
                  <Share2 className="w-4 h-4" />
                  <span>{t('race.share')}</span>
                </>
              )}
            </motion.button>
            {isConnectedToStrava && (
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                transition={{ type: "spring", stiffness: 400, damping: 10 }}
                onClick={() => window.location.href = '/create'}
                className="flex items-center space-x-2 bg-green-500 hover:bg-green-600 px-4 py-2 rounded-lg transition-colors"
              >
                <span>🏆</span>
                <span>{t('race.createChallenge')}</span>
              </motion.button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Main Race Tracks */}
          <div className="lg:col-span-2">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ staggerChildren: 0.1 }}
            >
              {raceTracks.map((track) => (
                <motion.div
                  key={track.sport}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                >
                  <RaceTrack
                    track={track}
                    timeRemaining={timeDisplay.ended ? t('race.ended') : t('race.timeLeft', { countdown: timeDisplay.countdown })}
                  />
                </motion.div>
              ))}
            </motion.div>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {hasResults && (
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6"
              >
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2 flex items-center">
                  <Trophy className="w-5 h-5 text-yellow-500 mr-2" />
                  {t('race.results')}
                </h3>
                {challenge?.status === ChallengeStatus.COMPLETED && (
                  <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">{t('race.challengeClosed')}</p>
                )}
                {finishers.length === 0 ? (
                  <p className="text-sm text-gray-500 dark:text-gray-400 italic">{t('race.noOneFinished')}</p>
                ) : (
                  <div className="space-y-2">
                    {finishers.slice(0, 10).map((p) => (
                      <div key={p.user.id} className="flex items-center space-x-3 p-2 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800">
                        <div className="w-8 text-sm font-mono text-gray-500 dark:text-gray-400">{p.finishPosition}.</div>
                        <img
                          src={
                            p.user.image ||
                            `https://ui-avatars.com/api/?name=${encodeURIComponent(p.user.name || t('common.user'))}&size=64&background=2563EB&color=fff`
                          }
                          alt={p.user.name}
                          className="w-8 h-8 rounded-full object-cover"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-gray-900 dark:text-white truncate">{p.user.name || t('common.user')}</div>
                          <div className="text-xs text-gray-400 dark:text-gray-500">
                            {typeof p.finalDistance === 'number'
                              ? `${p.finalDistance.toFixed(1)}km`
                              : typeof p.distance === 'number'
                                ? `${p.distance.toFixed(1)}km`
                                : ''}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
            <Leaderboard raceTracks={raceTracks} />
            {!isDemo && inviteCode && <TauntsPanel inviteCode={inviteCode} />}
            <ActivityFeed activities={feedActivities} user={feedUser} />

            {/* Show message when no Strava data */}
            {isConnectedToStrava &&
              !stravaData &&
              !isLoadingStrava &&
              !isDemo && (
              <div className="bg-white dark:bg-gray-900 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 text-center">
                <p className="text-gray-500 dark:text-gray-400 mb-2">{t('race.noStravaActivities')}</p>
                <p className="text-sm text-gray-400 dark:text-gray-500">{t('race.recentActivitiesWillAppear')}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default RaceView;