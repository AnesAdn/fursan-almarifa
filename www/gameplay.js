export const DAILY_MISSIONS = Object.freeze([
  Object.freeze({ id: 'correct', metric: 'correct', target: 10, title: 'صائد الإجابات', detail: 'أجب عن 10 أسئلة بشكل صحيح', icon: '🎯', rewardXp: 80, rewardCoins: 30 }),
  Object.freeze({ id: 'games', metric: 'games', target: 2, title: 'لا تتوقف', detail: 'أكمل جولتين حتى النهاية', icon: '⚔', rewardXp: 70, rewardCoins: 25 }),
  Object.freeze({ id: 'wins', metric: 'wins', target: 1, title: 'قاهر المنافسين', detail: 'اهزم خصماً آلياً واحداً', icon: '♛', rewardXp: 120, rewardCoins: 50 })
]);

const safeCount = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(999999, Math.floor(number)) : 0;
};

export function normalizeDailyMissionProgress(raw, today) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.date !== today) {
    return { date: today, correct: 0, games: 0, wins: 0, claimed: [] };
  }
  const validIds = new Set(DAILY_MISSIONS.map(mission => mission.id));
  return {
    date: today,
    correct: safeCount(raw.correct),
    games: safeCount(raw.games),
    wins: safeCount(raw.wins),
    claimed: Array.isArray(raw.claimed) ? [...new Set(raw.claimed.filter(id => validIds.has(id)))] : []
  };
}

export function getDailyMissionProgress(progress, missionId) {
  const mission = DAILY_MISSIONS.find(item => item.id === missionId);
  if (!mission) return { value: 0, target: 0, complete: false };
  const value = safeCount(progress?.[mission.metric]);
  return { value: Math.min(value, mission.target), target: mission.target, complete: value >= mission.target };
}

export function getStreakMultiplier(streak) {
  const count = safeCount(streak);
  if (count >= 7) return 1.75;
  if (count >= 5) return 1.5;
  if (count >= 3) return 1.25;
  return 1;
}

export function isShowdownRound(round, mode = 'classic') {
  const number = Number(round);
  return mode !== 'millionaire' && Number.isInteger(number) && number > 0 && number % 5 === 0;
}

export function calculateBattlePoints({ level = 1, timeLeft = 0, streak = 0, round = 1, mode = 'classic' } = {}) {
  const safeLevel = Math.max(1, Math.min(3, safeCount(level) || 1));
  const numericTime = Number(timeLeft);
  const safeTime = Math.max(0, Math.min(120, Number.isFinite(numericTime) ? numericTime : 0));
  const base = 100 + (safeLevel - 1) * 10 + safeTime * 2 + Math.min(30, Math.max(0, safeCount(streak) - 1) * 5);
  const streakMultiplier = getStreakMultiplier(streak);
  const showdownMultiplier = isShowdownRound(round, mode) ? 2 : 1;
  return { base, streakMultiplier, showdownMultiplier, points: Math.round(base * streakMultiplier * showdownMultiplier) };
}
