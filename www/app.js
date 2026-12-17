import { CATEGORIES, QUESTIONS, CATEGORY_MAP } from './questions.js';
import { CAMPAIGN_WORLDS, QUESTIONS_PER_STAGE, campaignStageKey, getStageStars, isStageUnlocked, getCampaignStats, getNextAvailableStage, getStageQuestions } from './progression.js';
import { DAILY_MISSIONS, normalizeDailyMissionProgress, getDailyMissionProgress, calculateBattlePoints, isShowdownRound } from './gameplay.js';

const STORE_KEY = 'fursan-almarifa-progress-v1';
const LEGACY_STORE_KEY = 'fursan-almarifa-progress-v2';
const FIREBASE_KEY = 'fursan-almarifa-firebase-v1';
const QUESTION_COUNT = 10;
const QUESTION_TIME = 20;
const ROOM_QUESTION_TIME = 20;
const SPEED_QUESTION_TIME = 10;
const RIVAL_ROSTER = Object.freeze([
  Object.freeze({ name: 'النمر الذهبي', icon: '🐯', title: 'خصم شرس' }),
  Object.freeze({ name: 'الصقر السريع', icon: '🦅', title: 'خصم سريع' }),
  Object.freeze({ name: 'فارس الظل', icon: '♞', title: 'خصم ذكي' })
]);
const ROOM_TEAM_IDS = Object.freeze(['falcons', 'tigers']);
const ROOM_TEAM_META = Object.freeze({
  falcons: Object.freeze({ id: 'falcons', name: 'الصقور', mascot: '🦅', slogan: 'سرعة • تركيز • حسم' }),
  tigers: Object.freeze({ id: 'tigers', name: 'النمور', mascot: '🐯', slogan: 'قوة • شجاعة • إصرار' })
});
function getRoomTeam(player, fallbackIndex = 0) {
  if (player?.team === 'falcons' || player?.team === 'tigers') return player.team;
  return fallbackIndex % 2 === 0 ? 'falcons' : 'tigers';
}
function chooseRoomTeam(players = {}, excludedUid = '') {
  const counts = { falcons: 0, tigers: 0 };
  Object.entries(players || {}).forEach(([uid, player], index) => {
    if (uid === excludedUid) return;
    counts[getRoomTeam(player, index)] += 1;
  });
  return counts.falcons <= counts.tigers ? 'falcons' : 'tigers';
}
function calculateRoomTeamStats(room = {}, questionBank = []) {
  const teams = ROOM_TEAM_IDS.map(id => ({ ...ROOM_TEAM_META[id], correct: 0, answered: 0, points: 0, players: [] }));
  const byId = new Map(teams.map(team => [team.id, team]));
  const questions = new Map((Array.isArray(questionBank) ? questionBank : []).map(question => [question.id, question]));
  const ids = Array.isArray(room?.match?.questionIds) ? room.match.questionIds : [];
  Object.entries(room?.players || {}).forEach(([uid, player], index) => {
    const teamId = getRoomTeam(player, index);
    const member = { uid, name: String(player?.name || 'فارس'), team: teamId, correct: 0, answered: 0, points: 0 };
    ids.forEach((questionId, questionIndex) => {
      const answer = room?.answers?.[uid]?.[questionIndex];
      if (!answer || !Number.isInteger(Number(answer.choice))) return;
      member.answered += 1;
      const question = questions.get(questionId);
      if (question && Number(answer.choice) === Number(question.correct)) member.correct += 1;
    });
    member.points = member.correct * 100;
    const team = byId.get(teamId);
    team.players.push(member);
    team.correct += member.correct;
    team.answered += member.answered;
    team.points += member.points;
  });
  teams.forEach(team => team.players.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ar')));
  return teams;
}

const LETTERS = ['أ', 'ب', 'ج', 'د'];
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const defaultState = () => ({
  name: 'فارس', xp: 0, bestScore: 0, games: 0, correct: 0, streak: 0, quizLength: 10,
  lastPlayed: '', dailyClaimed: '', sound: true, haptics: true, history: [], achievements: [], mistakes: [], favorites: [], campaign: {}, coins: 0,
  dailyMissions: { date: '', correct: 0, games: 0, wins: 0, claimed: [] }
});

function loadState() {
  try {
    let rawText = localStorage.getItem(STORE_KEY);
    if (!rawText) {
      rawText = localStorage.getItem(LEGACY_STORE_KEY);
      if (rawText) { try { localStorage.setItem(STORE_KEY, rawText); } catch { /* Migration is best effort. */ } }
    }
    const raw = JSON.parse(rawText || 'null');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaultState();
    const count = value => {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
    };
    const history = Array.isArray(raw.history) ? raw.history
      .filter(item => item && typeof item === 'object' && !Array.isArray(item))
      .slice(0, 30)
      .map(item => ({
        date: typeof item.date === 'string' ? item.date.slice(0, 10) : '',
        category: typeof item.category === 'string' ? item.category.slice(0, 20) : 'all',
        mode: typeof item.mode === 'string' ? item.mode.slice(0, 20) : 'classic',
        score: count(item.score), correct: count(item.correct),
        total: Math.max(1, count(item.total) || QUESTION_COUNT),
        accuracy: Math.min(100, count(item.accuracy)), xp: count(item.xp)
      })) : [];
    const achievements = Array.isArray(raw.achievements)
      ? [...new Set(raw.achievements.filter(item => typeof item === 'string').slice(0, 40))] : [];
    const knownQuestionIds = new Set(QUESTIONS.map(question => question.id));
    const favorites = Array.isArray(raw.favorites)
      ? [...new Set(raw.favorites.filter(id => typeof id === 'string' && knownQuestionIds.has(id)))].slice(0, 100) : [];
    const mistakes = Array.isArray(raw.mistakes) ? raw.mistakes
      .filter(item => item && typeof item === 'object' && knownQuestionIds.has(item.questionId))
      .slice(0, 100)
      .map(item => ({
        questionId: item.questionId,
        selectedAnswer: typeof item.selectedAnswer === 'string' ? item.selectedAnswer.slice(0, 180) : 'لم أجب',
        lastMissed: typeof item.lastMissed === 'string' ? item.lastMissed.slice(0, 10) : '',
        misses: Math.max(1, count(item.misses))
      })) : [];
    const campaignSource = raw.campaign && typeof raw.campaign === 'object' && !Array.isArray(raw.campaign) ? raw.campaign : {};
    const campaign = {};
    CAMPAIGN_WORLDS.forEach((world, worldIndex) => {
      world.stages.forEach((_, stageIndex) => {
        const key = campaignStageKey(worldIndex, stageIndex);
        const item = campaignSource[key];
        if (!item || typeof item !== 'object' || Array.isArray(item)) return;
        const stars = Math.min(3, count(item.stars));
        const bestCorrect = Math.min(QUESTIONS_PER_STAGE, count(item.bestCorrect));
        const attempts = Math.min(999, count(item.attempts));
        if (stars || bestCorrect || attempts) campaign[key] = { stars, bestCorrect, attempts };
      });
    });
    return {
      ...defaultState(), name: cleanName(raw.name || 'فارس'),
      xp: count(raw.xp), bestScore: count(raw.bestScore), games: count(raw.games),
      correct: count(raw.correct), streak: count(raw.streak),
      lastPlayed: typeof raw.lastPlayed === 'string' ? raw.lastPlayed.slice(0, 10) : '',
      dailyClaimed: typeof raw.dailyClaimed === 'string' ? raw.dailyClaimed.slice(0, 10) : '',
      sound: raw.sound !== false, haptics: raw.haptics !== false, history, achievements, mistakes, favorites, campaign, coins: Math.min(999999, count(raw.coins)), quizLength: [5, 10, 15].includes(Number(raw.quizLength)) ? Number(raw.quizLength) : 10,
      dailyMissions: normalizeDailyMissionProgress(raw.dailyMissions, localDateKey())
    };
  } catch { return defaultState(); }
}
let state = loadState();
let game = null;
let reviewMode = 'mistakes';
let timerHandle = null;
let matchIntroHandle = null;
let toastHandle = null;
let roomSession = null;
let firebaseApp = null;
let firebaseAuth = null;
let firebaseDb = null;
let firebaseSdk = null;
let roomTicker = null;

function cleanName(value) {
  return String(value || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 18) || 'فارس';
}
function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { showToast('تعذّر حفظ التقدّم على هذا الجهاز.'); }
}
function updateCoinWallet() {
  const wallet = $('#wallet-coins');
  if (wallet) wallet.textContent = state.coins.toLocaleString('ar');
}
function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function yesterdayKey() { const date = new Date(); date.setDate(date.getDate() - 1); return localDateKey(date); }
function levelFor(xp) { return Math.floor(Math.max(0, xp) / 500) + 1; }
function rankFor(level) {
  if (level >= 15) return 'فارس النخبة';
  if (level >= 10) return 'فارس ذهبي';
  if (level >= 6) return 'فارس متقدّم';
  if (level >= 3) return 'فارس مجتهد';
  return 'الفارس المبتدئ';
}
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastHandle);
  toastHandle = setTimeout(() => toast.classList.remove('show'), 2600);
}
function hapticFeedback(type = 'tap') {
  if (!state.haptics) return;
  try {
    const nativeFeedback = window.FursanHaptics && window.FursanHaptics[type];
    if (typeof nativeFeedback === 'function') { nativeFeedback().catch(() => {}); return; }
    if (typeof navigator.vibrate === 'function') {
      const pattern = type === 'success' ? [18, 24, 34] : type === 'warning' ? [45, 22, 45] : 12;
      navigator.vibrate(pattern);
    }
  } catch { /* Haptics are optional and must never block an answer. */ }
}
function playTone(kind = 'tap') {
  if (!state.sound) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    if (context.state === 'suspended') context.resume().catch(() => {});
    const cues = {
      tap: [[420, 0, .08, .025]],
      correct: [[660, 0, .12, .045], [880, .09, .16, .05]],
      wrong: [[220, 0, .2, .045], [170, .1, .18, .035]],
      countdown: [[470, 0, .14, .045]],
      go: [[620, 0, .12, .05], [790, .1, .14, .05], [1040, .22, .2, .055]],
      streak: [[660, 0, .11, .045], [880, .08, .12, .05], [1100, .17, .2, .05]],
      boss: [[330, 0, .18, .055], [440, .15, .18, .05], [660, .3, .28, .055]],
      victory: [[523, 0, .14, .05], [659, .12, .15, .05], [784, .24, .18, .055], [1047, .38, .3, .06]]
    };
    const notes = cues[kind] || cues.tap;
    let remaining = notes.length;
    for (const [frequency, offset, duration, volume] of notes) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + offset;
      oscillator.type = kind === 'boss' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + .018);
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
      oscillator.connect(gain); gain.connect(context.destination);
      oscillator.onended = () => { remaining -= 1; if (!remaining) context.close(); };
      oscillator.start(start);
      oscillator.stop(start + duration + .01);
    }
  } catch { /* Audio is optional and must never block gameplay. */ }
}
let mainNavigationTab = 'home';
function setScreen(name) {
  const target = document.getElementById(`screen-${name}`);
  if (!target) return;
  document.querySelectorAll('.screen').forEach(screen => screen.classList.toggle('active', screen === target));
  const destinationTab = ({home:'home',play:'play',campaign:'play',rooms:'rooms',review:'review',profile:'profile'})[name];
  if (destinationTab) mainNavigationTab = destinationTab;
  document.querySelectorAll('.nav-item').forEach(item => {
    const active = item.dataset.nav === mainNavigationTab;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  const navigation = $('.bottom-nav');
  if (navigation) navigation.style.display = name === 'quiz' ? 'none' : 'grid';
  document.body.dataset.screen = name;
  if (name !== 'quiz') delete document.body.dataset.playMode;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (name === 'home' || name === 'play') renderHome();
  if (name === 'campaign') renderCampaignMap();
  if (name === 'profile') renderProfile();
  if (name === 'review') renderReview();
}
function randomInt(max) { return Math.floor(Math.random() * max); }
function shuffle(items, random = Math.random) {
  const array = [...items];
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}
function seededRandom(seedText) {
  let seed = 2166136261;
  for (const char of seedText) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return () => {
    seed += 0x6D2B79F5;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const MILLIONAIRE_PRIZES = Object.freeze([100, 200, 300, 500, 1000, 2000, 4000, 8000, 16000, 32000, 64000, 125000, 250000, 500000, 1000000]);
const MILLIONAIRE_SAFE_STEPS = Object.freeze([4, 9]);

function getQuestions(category = 'all', mode = 'classic', requestedLength = QUESTION_COUNT) {
  const pool = category === 'all' ? QUESTIONS : QUESTIONS.filter(question => question.category === category);
  const count = mode === 'daily' ? QUESTION_COUNT : (mode === 'millionaire' ? 15 : ([5, 10, 15].includes(Number(requestedLength)) ? Number(requestedLength) : QUESTION_COUNT));
  const random = mode === 'daily' ? seededRandom(localDateKey()) : Math.random;
  const selected = mode === 'millionaire' ? shuffle(pool, random).slice(0, count).sort((a, b) => a.level - b.level) : shuffle(pool, random).slice(0, count);
  return selected.map(question => {
    const options = question.a.map((text, index) => ({ text, correct: index === question.correct }));
    const randomized = shuffle(options, random);
    return { ...question, a: randomized.map(option => option.text), correct: randomized.findIndex(option => option.correct) };
  });
}
function categoryName(id) { return id === 'all' ? 'كل المجالات' : (CATEGORY_MAP[id]?.name || 'ميدان المعرفة'); }
function renderQuizLengthPicker() {
  const selected = [5, 10, 15].includes(Number(state.quizLength)) ? Number(state.quizLength) : 10;
  $$('.quiz-length-choice').forEach(button => {
    const active = Number(button.dataset.length) === selected;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('is-selected', active);
  });
  const label = $('#quiz-length-current');
  if (label) label.textContent = selected.toLocaleString('ar') + ' أسئلة';
  const classicLabel = $('.tile-classic .home-arena-copy small');
  const speedLabel = $('.tile-speed .home-arena-copy small');
  if (classicLabel) classicLabel.textContent = selected.toLocaleString('ar') + ' أسئلة • 20 ثانية';
  if (speedLabel) speedLabel.textContent = selected.toLocaleString('ar') + ' أسئلة • 10 ثوانٍ لكل سؤال';
}
function setQuizLength(value) {
  const length = Number(value);
  if (![5, 10, 15].includes(length)) return;
  if (state.quizLength === length) return;
  state.quizLength = length;
  persist();
  renderQuizLengthPicker();
  showToast('تم حفظ الجولة المفضّلة: ' + length.toLocaleString('ar') + ' أسئلة.');
}
function getDailyMissionState() {
  const current = normalizeDailyMissionProgress(state.dailyMissions, localDateKey());
  if (current.date !== state.dailyMissions?.date) {
    state.dailyMissions = current;
    persist();
  }
  return state.dailyMissions;
}
function renderDailyMissions() {
  const list = $('#daily-missions-list');
  if (!list) return;
  const progress = getDailyMissionState();
  let completed = 0;
  list.innerHTML = DAILY_MISSIONS.map(mission => {
    const snapshot = getDailyMissionProgress(progress, mission.id);
    const claimed = progress.claimed.includes(mission.id);
    if (snapshot.complete) completed += 1;
    const percent = Math.round(snapshot.value / mission.target * 100);
    const buttonText = claimed ? 'تم الاستلام ✓' : snapshot.complete ? 'استلم الجائزة' : 'واصل اللعب ←';
    const action = claimed ? '' : snapshot.complete ? 'claim-daily-mission' : 'start-mixed';
    return '<article class="daily-mission-card ' + (snapshot.complete ? 'is-ready ' : '') + (claimed ? 'is-claimed' : '') + '">' +
      '<div class="daily-mission-icon">' + mission.icon + '</div>' +
      '<div class="daily-mission-copy"><strong>' + mission.title + '</strong><small>' + mission.detail + '</small>' +
      '<div class="daily-mission-progress"><span style="width:' + percent + '%"></span></div>' +
      '<div class="daily-mission-meta"><span>' + snapshot.value.toLocaleString('ar') + ' / ' + mission.target.toLocaleString('ar') + '</span><b>+' + mission.rewardXp + ' XP • +' + mission.rewardCoins + ' ◈</b></div></div>' +
      '<button type="button" class="daily-mission-action" ' + (claimed ? 'disabled' : '') + (action ? ' data-action="' + action + '"' : '') + ' data-mission-id="' + mission.id + '">' + buttonText + '</button></article>';
  }).join('');
  const summary = $('#daily-missions-summary');
  if (summary) summary.textContent = completed === DAILY_MISSIONS.length
    ? 'اكتملت كل عقود اليوم — استلم جوائزك!'
    : completed.toLocaleString('ar') + ' من ' + DAILY_MISSIONS.length.toLocaleString('ar') + ' مهمات مكتملة';
}
function claimDailyMission(missionId) {
  const mission = DAILY_MISSIONS.find(item => item.id === missionId);
  if (!mission) return;
  const progress = getDailyMissionState();
  if (progress.claimed.includes(mission.id)) { showToast('استلمت جائزة هذه المهمة بالفعل.'); return; }
  if (!getDailyMissionProgress(progress, mission.id).complete) { showToast('أكمل المهمة أولاً لتحصل على جائزتها.'); return; }
  progress.claimed.push(mission.id);
  const previousLevel = levelFor(state.xp);
  state.xp = Math.min(999999999, state.xp + mission.rewardXp);
  state.coins = Math.min(999999, state.coins + mission.rewardCoins);
  persist();
  updateCoinWallet();
  renderDailyMissions();
  renderHome();
  showToast('جائزة ' + mission.title + ': +' + mission.rewardXp + ' XP و +' + mission.rewardCoins + ' عملة!');
  if (levelFor(state.xp) > previousLevel) playTone('victory');
}
function renderHome() {
  const level = levelFor(state.xp);
  const intoLevel = state.xp % 500;
  const visibleStreak = (state.lastPlayed === localDateKey() || state.lastPlayed === yesterdayKey()) ? state.streak : 0;
  $('#welcome-name').textContent = state.name;
  $('#lobby-player-name').textContent = state.name;
  $('#lobby-avatar').textContent = [...state.name][0] || 'ف';
  $('#lobby-player-level').textContent = 'LV.' + String(level).padStart(2, '0');
  $('#home-player-avatar').textContent = [...state.name][0] || 'ف';
  $('#top-name').textContent = state.name;
  $('#stat-xp').textContent = state.xp.toLocaleString('ar');
  updateCoinWallet();
  renderQuizLengthPicker();
  $('#stat-level').textContent = level.toLocaleString('ar');
  $('#stat-streak').textContent = visibleStreak.toLocaleString('ar');
  $('#stat-best').textContent = state.bestScore.toLocaleString('ar');
  $('#review-home-count').textContent = state.mistakes.length.toLocaleString('ar');
  const campaignSnapshot = getCampaignStats(state.campaign);
  $('#home-campaign-stars').textContent = campaignSnapshot.totalStars.toLocaleString('ar');
  $('#home-campaign-completed').textContent = campaignSnapshot.completedStages.toLocaleString('ar') + ' من ' + campaignSnapshot.totalStages.toLocaleString('ar') + ' مرحلة';
  $('#home-campaign-progress').style.width = (campaignSnapshot.completedStages / campaignSnapshot.totalStages * 100) + '%';
  const homeNext = getNextAvailableStage(state.campaign);
  const homeNextWorld = CAMPAIGN_WORLDS[homeNext.worldIndex];
  $('#home-campaign-next').textContent = homeNextWorld.title + ' — ' + homeNextWorld.stages[homeNext.stageIndex].title;
  $('#level-title').textContent = rankFor(level);
  $('#level-number').textContent = String(level).padStart(2, '0');
  $('#level-fill').style.width = `${Math.round(intoLevel / 500 * 100)}%`;
  $('#level-xp-label').textContent = `${intoLevel} / 500 XP`;
  $('#level-next-label').textContent = `${500 - intoLevel} نقطة للمستوى التالي`;
  const dailyDone = state.dailyClaimed === localDateKey();
  const dailyCard = $('#home-daily-card');
  const dailyStatus = $('#home-daily-status');
  const dailyTitle = $('#home-daily-title');
  const dailyDescription = $('#home-daily-description');
  const dailyReward = $('#home-daily-reward');
  const homeDailyButton = $('#home-daily-button');
  const dailyButton = $('[data-action="daily"]');
  if (dailyCard) dailyCard.classList.toggle('is-complete', dailyDone);
  if (dailyStatus) dailyStatus.textContent = dailyDone ? 'تم إنجاز مهمة اليوم' : 'مهمة اليوم متاحة';
  if (dailyTitle) dailyTitle.textContent = dailyDone ? 'أحسنت، أنهيت تحدّي اليوم!' : 'بوابة اليوم مفتوحة';
  if (dailyDescription) dailyDescription.textContent = dailyDone
    ? 'حصلت على مكافأتك اليومية. يمكنك مواصلة التدريب، وتعود مهمة جديدة غداً.'
    : '10 أسئلة في جولة واحدة. أكملها لتحصل على 100 نقطة خبرة إضافية.';
  if (dailyReward) dailyReward.textContent = dailyDone ? 'تم استلام +100 XP' : '+100 XP';
  if (homeDailyButton) {
    $('#home-daily-button-label').textContent = dailyDone ? 'تدرّب مرة أخرى' : 'ابدأ مهمة اليوم';
    homeDailyButton.setAttribute('aria-label', dailyDone ? 'ابدأ تدريباً إضافياً' : 'ابدأ مهمة اليوم');
  }
  if (dailyButton) {
    const dailyLabel = $('#home-daily-button-label');
    if (dailyLabel) dailyLabel.textContent = dailyDone ? 'تدرّب مرة أخرى' : 'ابدأ المهمة';
  }
  $$('.category-card[data-category]').forEach(card => {
    const count = QUESTIONS.filter(question => question.category === card.dataset.category).length;
    const label = $('.category-count', card);
    if (label) label.textContent = `${count.toLocaleString('ar')} سؤالاً`;
  });
  renderAchievementStrip();
  renderDailyMissions();
  renderCampaignMap();
}

function renderCampaignMap() {
  const stats = getCampaignStats(state.campaign);
  const completed = stats.completedStages;
  $("#campaign-stars").textContent = stats.totalStars.toLocaleString("ar");
  $("#campaign-completed").textContent = completed.toLocaleString("ar") + " / " + stats.totalStages.toLocaleString("ar") + " مرحلة";
  $("#campaign-progress-fill").style.width = (completed / stats.totalStages * 100) + "%";
  $(".campaign-overall-track").setAttribute("aria-valuenow", String(completed));
  const next = getNextAvailableStage(state.campaign);
  const nextWorld = CAMPAIGN_WORLDS[next.worldIndex];
  const nextStage = nextWorld.stages[next.stageIndex];
  $("#campaign-next-label").textContent = nextWorld.title + " — " + nextStage.title;
  $(".campaign-continue-button").innerHTML = (completed === stats.totalStages ? "أعد الختام" : "واصل اللعب") + " <span>←</span>";

  $("#campaign-map").innerHTML = CAMPAIGN_WORLDS.map((world, worldIndex) => {
    const records = world.stages.map((_, stageIndex) =>
      state.campaign[campaignStageKey(worldIndex, stageIndex)] || {stars:0,bestCorrect:0,attempts:0}
    );
    const worldOpen = isStageUnlocked(state.campaign, worldIndex, 0);
    const worldComplete = records.every(record => record.stars >= 1);
    const worldClass = worldComplete ? "is-complete" : worldOpen ? "is-current" : "is-locked";
    const worldStatus = worldComplete ? "تم فتح الميدان" : worldOpen ? "الميدان متاح" : "أكمل الميدان السابق";
    const stageNodes = world.stages.map((stage, stageIndex) => {
      const record = records[stageIndex];
      const open = isStageUnlocked(state.campaign, worldIndex, stageIndex);
      const complete = record.stars > 0;
      const isBoss = stageIndex === 2;
      const stateClass = !open ? "is-locked" : complete ? "is-complete" : "is-current";
      const stars = [0,1,2].map(i => '<i class="' + (i < record.stars ? "earned" : "") + '">★</i>').join("");
      const rightLabel = complete ? record.bestCorrect + "/6 صحيحة" : open ? (isBoss ? "اختبار النخبة • 15ث" : "6 أسئلة • 20ث") : "مقفلة";
      const stageBadge = isBoss ? "اختبار ختامي" : stageIndex === 0 ? "مرحلة تأسيسية" : "مرحلة متقدمة";
      const icon = !open ? "⌑" : complete ? "✓" : isBoss ? "♛" : "→";
      const aria = "الميدان " + world.title + "، المرحلة " + (stageIndex+1) + "، " + stage.title + (open ? "" : "، مغلقة");
      return '<button class="campaign-stage-node ' + stateClass + (isBoss ? " is-boss" : "") + '" type="button" data-action="campaign-stage" data-world-index="' + worldIndex + '" data-stage-index="' + stageIndex + '"' + (open ? "" : " disabled") + ' aria-label="' + escapeHTML(aria) + '">' +
        '<span class="stage-node-medal">' + icon + '</span>' +
        '<span class="stage-node-copy"><small>' + stageBadge + ' • ' + (stageIndex+1) + '</small><strong>' + escapeHTML(stage.title) + '</strong><em>' + rightLabel + '</em></span>' +
        '<span class="stage-node-reward"><span>' + stars + '</span><small>' + record.stars + '/3</small></span>' +
      '</button>';
    }).join("");
    const worldDone = records.filter(record => record.stars > 0).length;
    const starsTotal = records.reduce((sum, record) => sum + record.stars, 0);
    return '<article class="campaign-world ' + worldClass + '">' +
      '<div class="campaign-world-heading"><div class="campaign-world-emblem">' + world.icon + '</div>' +
      '<div class="campaign-world-copy"><small>الميدان ' + String(worldIndex+1).padStart(2,"0") + '</small><h3>' + escapeHTML(world.title) + '</h3><p>' + escapeHTML(world.subtitle) + '</p></div>' +
      '<span class="campaign-world-status">' + worldStatus + '</span></div>' +
      '<div class="campaign-stage-path">' + stageNodes + '</div>' +
      '<div class="campaign-world-foot"><span>' + worldDone + ' / 3 مراحل مكتملة</span><strong>' + starsTotal + ' / 9 نجوم</strong></div>' +
    '</article>';
  }).join("");
}

function continueCampaign() {
  const next = getNextAvailableStage(state.campaign);
  startCampaignStage(next.worldIndex, next.stageIndex);
}

function startCampaignStage(worldIndex, stageIndex) {
  const world = CAMPAIGN_WORLDS[worldIndex];
  if (!world || !Number.isInteger(stageIndex) || stageIndex < 0 || stageIndex >= world.stages.length) {
    showToast("هذه المرحلة غير متاحة.");
    return;
  }
  if (!isStageUnlocked(state.campaign, worldIndex, stageIndex)) {
    showToast("أكمل المرحلة السابقة أولاً لفتح هذه البوابة.");
    return;
  }
  const fixedPool = getStageQuestions(QUESTIONS, world.category, stageIndex);
  if (fixedPool.length !== QUESTIONS_PER_STAGE) {
    showToast("تعذّر تحميل أسئلة هذه المرحلة. تحقق من بنك الأسئلة.");
    return;
  }
  const questions = shuffle(fixedPool).map(question => {
    const options = shuffle(question.a.map((text,index)=>({text,correct:index===question.correct})));
    return {...question,a:options.map(option=>option.text),correct:options.findIndex(option=>option.correct)};
  });
  clearInterval(timerHandle);
  clearTimeout(matchIntroHandle);
  const stage = world.stages[stageIndex];
  const timeLimit = stageIndex === 2 ? 15 : QUESTION_TIME;
  game = {
    category:world.category, mode:"campaign", campaignStage:{worldIndex,stageIndex}, questions,
    index:0,score:0,correct:0,streak:0,bestStreak:0,answers:[],timeLimit,timeLeft:timeLimit,
    rival:RIVAL_ROSTER[randomInt(RIVAL_ROSTER.length)],rivalEnabled:true,rivalScore:0,rivalCorrect:0,rivalStreak:0,rivalAnswers:[],introActive:true,
    deadline:0,submitted:false,finished:false,awardedDaily:false,startedAt:Date.now(),
    powerups:{fiftyUsed:false,timeUsed:false},
    lastConfig:{category:world.category,mode:"campaign",worldIndex,stageIndex}
  };
  $("#quiz-mode-label").textContent = "رحلة الفارس • " + world.title;
  $("#quiz-category-title").textContent = stage.title + (stageIndex === 2 ? " • اختبار النخبة" : " • المرحلة " + (stageIndex+1));
  $("#question-mode-tag").textContent = stageIndex === 2 ? "اختبار النخبة" : "طور المغامرة";
  setScreen("quiz");
  renderQuestion();
  startMatchIntro();
}

const ACHIEVEMENTS = [
  { id:'first', icon:'✦', title:'خطوة أولى', detail:'أكمل أول جولة', test:() => state.games >= 1 },
  { id:'perfect', icon:'♛', title:'الفارس الكامل', detail:'أكمل جولة دون أخطاء', test:() => (state.history || []).some(item => item.correct === item.total && item.total >= 5) },
  { id:'five', icon:'⚔', title:'لا يعرف الملل', detail:'أكمل 5 جولات', test:() => state.games >= 5 },
  { id:'streak3', icon:'♨', title:'مواظب', detail:'حافظ على 3 أيام متتالية', test:() => state.streak >= 3 },
  { id:'streak7', icon:'☼', title:'شعلة المعرفة', detail:'حافظ على 7 أيام متتالية', test:() => state.streak >= 7 },
  { id:'xp500', icon:'◈', title:'جامع الخبرة', detail:'اجمع 500 نقطة خبرة', test:() => state.xp >= 500 },
  { id:'correct50', icon:'✓', title:'ذاكرة قوية', detail:'50 إجابة صحيحة', test:() => state.correct >= 50 },
  { id:'explorer', icon:'⌘', title:'المستكشف', detail:'العب في المجالات الأربعة', test:() => new Set((state.history || []).map(item => item.category)).size >= 4 },
  { id:'daily3', icon:'☾', title:'رفيق التحدّي', detail:'3 تحديات يومية', test:() => (state.history || []).filter(item => item.mode === 'daily').length >= 3 },
  { id:'campaign1', icon:'⚔', title:'فاتح البوابات', detail:'اجتز أول مرحلة في الحملة', test:() => Object.values(state.campaign || {}).some(item => item.stars >= 1) },
  { id:'campaignWorld', icon:'♜', title:'سيد الميدان', detail:'أكمل ميداناً بجميع مراحله', test:() => CAMPAIGN_WORLDS.some((world,wi)=>world.stages.every((_,si)=>(state.campaign[campaignStageKey(wi,si)]?.stars||0)>=1)) },
  { id:'campaignPerfect', icon:'✶', title:'جامع النجوم', detail:'احصل على 3 نجوم في جميع المراحل', test:() => CAMPAIGN_WORLDS.every((world,wi)=>world.stages.every((_,si)=>(state.campaign[campaignStageKey(wi,si)]?.stars||0)===3)) },
];
function unlocked(id) { return state.achievements.includes(id); }
function evaluateAchievements() {
  const fresh = ACHIEVEMENTS.filter(item => item.test() && !unlocked(item.id));
  if (!fresh.length) return;
  state.achievements.push(...fresh.map(item => item.id));
  fresh.forEach(item => showToast(`وسام جديد: ${item.title} ${item.icon}`));
  persist();
}
function renderAchievementStrip() {
  const container = $('#achievement-strip');
  const showcase = ACHIEVEMENTS.slice(0, 4);
  container.innerHTML = showcase.map(item => `<article class="achievement-mini ${unlocked(item.id) ? '' : 'locked'}"><span class="badge-icon">${item.icon}</span><div><strong>${escapeHTML(item.title)}</strong><small>${unlocked(item.id) ? 'تم فتح الوسام' : escapeHTML(item.detail)}</small></div></article>`).join('');
}
function startQuiz(category = 'all', mode = 'classic', requestedLength = null) {
  clearInterval(timerHandle);
  clearTimeout(matchIntroHandle);
  const dailyAlready = mode === 'daily' && state.dailyClaimed === localDateKey();
  const selectedCount = mode === 'daily' ? QUESTION_COUNT : mode === 'millionaire' ? 15 : ([5, 10, 15].includes(Number(requestedLength)) ? Number(requestedLength) : ([5, 10, 15].includes(Number(state.quizLength)) ? Number(state.quizLength) : QUESTION_COUNT));
  const questions = getQuestions(category, mode, selectedCount);
  if (questions.length < selectedCount) { showToast('عدد الأسئلة في هذا المجال لا يكفي لهذا الطول من الجولة.'); return; }
  const rival = mode === 'millionaire' ? null : RIVAL_ROSTER[randomInt(RIVAL_ROSTER.length)];
  game = {
    category, mode: dailyAlready ? 'classic' : mode, questions, index: 0, score: 0, correct: 0, streak: 0,
    rival, rivalEnabled: Boolean(rival), rivalScore: 0, rivalCorrect: 0, rivalStreak: 0, rivalAnswers: [], bestStreak: 0, introActive: true, finished: false,
    answers: [], selectedChoice: null, lifelines: { fifty: false, audience: false, switch: false }, millionairePrize: 0, safePrize: 0, finalPrize: 0, failed: false,
    timeLimit: mode === 'speed' ? SPEED_QUESTION_TIME : mode === 'millionaire' ? 0 : QUESTION_TIME, timeLeft: mode === 'speed' ? SPEED_QUESTION_TIME : mode === 'millionaire' ? 0 : QUESTION_TIME, deadline: 0, submitted: false, awardedDaily: !dailyAlready,
    startedAt: Date.now(), lastConfig: { category, mode: dailyAlready && mode === 'daily' ? 'classic' : mode, count: selectedCount }
  };
  document.body.dataset.playMode = game.mode;
  $('#quiz-mode-label').textContent = mode === 'daily'
    ? (dailyAlready ? 'مراجعة تحدّي اليوم' : 'تحدّي اليوم')
    : mode === 'speed'
      ? `سباق السرعة • ${selectedCount.toLocaleString('ar')} سؤالاً • 10 ثوانٍ`
      : `تحدّي فردي • ${selectedCount.toLocaleString('ar')} سؤالاً`;
  if (mode === 'millionaire') $('#quiz-mode-label').textContent = 'التحدّي الذهبي • 15 سؤالاً';
  $('#quiz-category-title').textContent = categoryName(category);
  setScreen('quiz');
  renderQuestion();
  startMatchIntro();
}
function renderArenaHUD() {
  if (!game) return;
  const currentRound = $('#arena-round-current');
  const roundTotal = $('#arena-round-total');
  const currentScore = $('#arena-current-score');
  const currentStreak = $('#arena-current-streak');
  const matchStatus = $('#arena-match-status');
  const shell = $('#arena-match-shell');
  const roundNumber = game.index + 1;
  const showdown = isShowdownRound(roundNumber, game.mode);
  if (currentRound) currentRound.textContent = roundNumber.toLocaleString('ar', { minimumIntegerDigits: 2, useGrouping: false });
  if (roundTotal) roundTotal.textContent = 'من ' + game.questions.length.toLocaleString('ar');
  if (currentScore) currentScore.textContent = game.score.toLocaleString('ar');
  if (currentStreak) currentStreak.textContent = game.streak.toLocaleString('ar');
  if (matchStatus) matchStatus.textContent = game.mode === 'millionaire' ? 'اختبار القمة' : showdown ? 'جولة الحسم' : game.mode === 'speed' ? 'سباق البرق' : game.mode === 'daily' ? 'مهمة اليوم' : game.mode === 'campaign' ? 'رحلة الفارس' : 'المواجهة الكبرى';
  if (shell) shell.classList.toggle('is-showdown', showdown);
}
function renderQuestion() {
  if (!game) return;
  game.selectedChoice = null;
  const confirmButton = $('#confirm-millionaire-answer');
  if (confirmButton) confirmButton.hidden = true;
  const quizLayout = $('.studio-play-layout');
  if (quizLayout) quizLayout.classList.toggle('has-ladder', game.mode === 'millionaire');
  const question = game.questions[game.index];
  game.timeLeft = game.mode === 'millionaire' ? 0 : (game.timeLimit || QUESTION_TIME);
  game.deadline = Date.now() + game.timeLeft * 1000;
  game.paused = false;
  game.submitted = false;
  const category = CATEGORY_MAP[question.category];
  const level = ['سهل', 'متوسط', 'متقدّم'][Math.min(2, Math.max(0, question.level - 1))];
  $('#question-counter').textContent = `السؤال ${game.index + 1} من ${game.questions.length}`;
  $('#quiz-score').textContent = `${game.score.toLocaleString('ar')} نقطة`;
  renderArenaHUD();
  $('#quiz-progress-fill').style.width = `${(game.index / game.questions.length) * 100}%`;
  $('.quiz-progress').setAttribute('aria-valuemax', String(game.questions.length));
  $('.quiz-progress').setAttribute('aria-valuenow', String(game.index));
  $('#question-level').textContent = `مستوى ${level}`;
  $('#question-category').textContent = category?.name || '';
  $('#question-text').textContent = question.q;
  $('#question-mode-tag').textContent = game.mode === "campaign" ? (game.campaignStage.stageIndex === 2 ? "اختبار النخبة" : "طور المغامرة") : game.mode === "millionaire" ? "التحدّي الذهبي" : game.mode === "speed" ? "سباق السرعة" : game.mode === "daily" ? "مهمة اليوم" : "تحدٍ فردي";
  const showdown = isShowdownRound(game.index + 1, game.mode);
  $('.question-stage').classList.toggle('boss-round', showdown || (game.mode === "campaign" && game.campaignStage?.stageIndex === 2));
  $('#showdown-banner').hidden = !showdown;
  if (showdown) {
    $('#showdown-title').textContent = 'السؤال ' + (game.index + 1).toLocaleString('ar') + ' • سؤال الحسم';
    $('#showdown-detail').textContent = 'النقاط مضاعفة ×2. سؤال واحد قد يقلب نتيجة المواجهة!';
    playTone('boss');
    hapticFeedback('warning');
  }
  if (showdown) document.body.dataset.showdown = 'true'; else delete document.body.dataset.showdown;
  renderBookmarkButton(question.id);
  $('#millionaire-lifelines').hidden = game.mode !== "millionaire";
  $('#audience-panel').hidden = true;
  renderPrizeLadder();
  renderMillionaireLifelines();
  $('#answers-grid').innerHTML = question.a.map((answer, index) => `<button class="answer-option" data-choice="${index}"><span class="answer-letter">${LETTERS[index]}</span><span class="answer-text">${escapeHTML(answer)}</span></button>`).join('');
  $('#campaign-powerups').hidden = game.mode !== "campaign";
  updateCampaignPowerups();
  $('#answer-feedback').hidden = true;
  $('#answer-feedback').classList.remove('is-wrong');
  $('#next-question').hidden = true;
  $('#timer-chip').classList.remove('urgent');
  $('#timer-chip').hidden = game.mode === "millionaire";
  $('#timer-value').textContent = String(game.timeLeft);
  updateQuizTimerDial();
  renderQuizStreak();
  updateDuelArena();
  $('#streak-hint').textContent = game.streak >= 2 ? `سلسلة رائعة: ${game.streak} إجابات متتالية` : 'ابدأ سلسلة الإجابات الصحيحة';
  clearInterval(timerHandle);
  timerHandle = game.introActive || game.mode === "millionaire" ? null : setInterval(tickTimer, 200);
}
function startMatchClock() {
  if (!game) return;
  game.introActive = false;
  game.paused = false;
  const overlay = $('#match-intro');
  if (overlay) overlay.hidden = true;
  clearInterval(timerHandle);
  if (game.mode === 'millionaire') { timerHandle = null; return; }
  game.deadline = Date.now() + Math.max(1, game.timeLeft) * 1000;
  timerHandle = setInterval(tickTimer, 200);
}
function startMatchIntro() {
  if (!game) return;
  const overlay = $('#match-intro');
  if (!overlay) { startMatchClock(); return; }
  clearTimeout(matchIntroHandle);
  game.introActive = true;
  game.paused = false;
  overlay.hidden = false;
  $('#match-intro-player').textContent = state.name;
  $('#match-intro-player-avatar').textContent = [...state.name][0] || 'ف';
  $('#match-intro-rival').textContent = game.rival?.name || (game.mode === 'millionaire' ? 'سلّم الجوائز' : 'حارس البوابة');
  $('#match-intro-rival-avatar').textContent = game.rival?.icon || '♛';
  $('#match-intro-rival-type').textContent = game.rival ? 'خصم آلي' : game.mode === 'millionaire' ? 'التحدّي الذهبي' : 'اختبار المرحلة';
  $('#match-intro-kicker').textContent = game.mode === 'millionaire' ? 'FURSAN • THE GOLDEN CHALLENGE' : game.mode === 'campaign' ? 'FURSAN • CAMPAIGN BATTLE' : 'FURSAN • MAIN EVENT';
  $('#match-intro-title').textContent = game.mode === 'millionaire' ? 'طريقك إلى الجائزة الكبرى' : game.mode === 'campaign' ? 'افتح بوابة الميدان' : 'المواجهة على وشك البدء';
  $('#match-intro-subtitle').textContent = game.mode === 'speed' ? 'الوقت قصير… القرار السريع يصنع الفارق.' : 'ركّز، احسم، ولا تمنح خصمك فرصة.';
  let count = 3;
  const tick = () => {
    if (!game || !game.introActive) return;
    const counter = $('#match-intro-count');
    counter.classList.remove('is-changing');
    void counter.offsetWidth;
    counter.textContent = count > 0 ? String(count) : 'انطلق!';
    counter.classList.add('is-changing');
    playTone(count > 0 ? 'countdown' : 'go');
    hapticFeedback(count > 0 ? 'tap' : 'success');
    if (count <= 0) { matchIntroHandle = setTimeout(startMatchClock, 520); return; }
    count -= 1;
    matchIntroHandle = setTimeout(tick, 650);
  };
  tick();
}
function skipMatchIntro() {
  if (!game?.introActive) return;
  clearTimeout(matchIntroHandle);
  matchIntroHandle = null;
  startMatchClock();
  hapticFeedback('tap');
}
function renderPrizeLadder() {
  const ladder = $('#prize-ladder');
  if (!ladder || !game) return;
  ladder.hidden = game.mode !== "millionaire";
  if (game.mode !== "millionaire") return;
  const list = $('#prize-ladder-steps');
  if (!list) return;
  const completedCurrent = game.submitted && game.answers[game.index]?.isCorrect;
  $('#prize-ladder-status').textContent = "السؤال " + Math.min(15, game.index + 1).toLocaleString('ar') + " من 15 • " + game.correct.toLocaleString('ar') + " صحيحة";
  list.innerHTML = MILLIONAIRE_PRIZES.map((prize, index) => {
    const passed = index < game.index || (index === game.index && completedCurrent);
    const current = index === game.index && !game.submitted;
    const safe = MILLIONAIRE_SAFE_STEPS.includes(index);
    const failed = game.failed && index === game.index;
    return '<div class="prize-rung ' + (passed ? 'is-passed ' : '') + (current ? 'is-current ' : '') + (safe ? 'is-safe ' : '') + (failed ? 'is-failed' : '') + '"><span class="prize-rung-number">' + (index + 1).toLocaleString('ar') + '</span><strong>' + prize.toLocaleString('en-US') + '</strong>' + (safe ? '<i>أمان</i>' : '') + '</div>';
  }).reverse().join('');
}
function renderMillionaireLifelines() {
  const panel = $('#millionaire-lifelines');
  if (!panel || !game) return;
  panel.hidden = game.mode !== "millionaire";
  const lifelines = game.lifelines || (game.lifelines = { fifty: false, audience: false, switch: false });
  panel.querySelectorAll('[data-lifeline]').forEach(button => {
    const used = Boolean(lifelines[button.dataset.lifeline]);
    button.disabled = game.submitted || game.selectedChoice !== null || used;
    button.classList.toggle('is-used', used);
    button.setAttribute('aria-label', (button.querySelector('span')?.textContent || 'وسيلة مساعدة') + (used ? '، استُخدمت' : ''));
  });
}
function useMillionaireLifeline(kind) {
  if (!game || game.mode !== "millionaire" || game.submitted || game.paused) return;
  const lifelines = game.lifelines || (game.lifelines = { fifty: false, audience: false, switch: false });
  if (!['fifty', 'audience', 'switch'].includes(kind) || lifelines[kind]) return;
  const question = game.questions[game.index];
  if (kind === 'fifty') {
    const wrong = [...document.querySelectorAll('.answer-option')].filter(button => Number(button.dataset.choice) !== question.correct && !button.hidden);
    if (wrong.length < 2) return;
    shuffle(wrong).slice(0, 2).forEach(button => { button.hidden = true; button.setAttribute('aria-hidden', 'true'); });
    lifelines.fifty = true;
    showToast('50:50 — حُذفت إجابتان غير صحيحتين.');
  } else if (kind === 'audience') {
    const correctShare = 48 + Math.floor(Math.random() * 31);
    const wrongIndices = [0, 1, 2, 3].filter(index => index !== question.correct);
    const weights = wrongIndices.map(() => .25 + Math.random());
    const weightTotal = weights.reduce((sum, value) => sum + value, 0);
    let distributed = 0;
    const votes = [0, 0, 0, 0];
    votes[question.correct] = correctShare;
    wrongIndices.forEach((index, position) => {
      const share = position === wrongIndices.length - 1 ? 100 - correctShare - distributed : Math.floor((100 - correctShare) * weights[position] / weightTotal);
      votes[index] = share;
      distributed += share;
    });
    $('#audience-bars').innerHTML = votes.map((value, index) => '<div class="audience-bar-row"><span>' + LETTERS[index] + '</span><div class="audience-bar-track"><i style="width:' + value + '%"></i></div><strong>' + value + '%</strong></div>').join('');
    $('#audience-panel').hidden = false;
    lifelines.audience = true;
    showToast('ظهر تصويت افتراضي يساعدك على التفكير.');
  } else if (kind === 'switch') {
    let candidates = QUESTIONS.filter(item => (game.category === 'all' || item.category === game.category) && !game.questions.some(existing => existing.id === item.id));
    if (!candidates.length) candidates = QUESTIONS.filter(item => game.category === 'all' || item.category === game.category);
    const replacement = shuffle(candidates)[0];
    if (!replacement) { showToast('لا يوجد سؤال بديل متاح الآن.'); return; }
    const randomized = shuffle(replacement.a.map((text, index) => ({ text, correct: index === replacement.correct })));
    game.questions[game.index] = { ...replacement, a: randomized.map(item => item.text), correct: randomized.findIndex(item => item.correct) };
    lifelines.switch = true;
    renderQuestion();
    showToast('تم استبدال السؤال بسؤال جديد.');
    return;
  }
  renderMillionaireLifelines();
}
function updateQuizTimerDial() {
  const chip = $('#timer-chip');
  if (!chip || !game) return;
  const total = Math.max(1, game.timeLimit || QUESTION_TIME, game.timeLeft);
  const remaining = Math.max(0, Math.min(total, game.timeLeft));
  const progress = Math.round((remaining / total) * 360);
  chip.style.setProperty('--timer-progress', progress + 'deg');
  chip.setAttribute('aria-label', 'الوقت المتبقي ' + remaining + ' ثانية');
}
function renderQuizStreak() {
  const chip = $('#quiz-combo');
  if (!chip || !game) return;
  const active = game.streak >= 2;
  const multiplier = game.streak >= 7 ? '×1.75' : game.streak >= 5 ? '×1.5' : game.streak >= 3 ? '×1.25' : '×1';
  chip.hidden = !active;
  chip.classList.toggle('is-hot', active && game.streak >= 4);
  chip.classList.toggle('is-legendary', game.streak >= 7);
  if (active) {
    $('#quiz-combo-count').textContent = game.streak.toLocaleString('ar');
    $('#quiz-combo-multiplier').textContent = multiplier;
  }
}
function updateDuelArena(turn = null) {
  const panel = $('#duel-arena');
  if (!panel || !game) return;
  panel.hidden = !game.rivalEnabled;
  if (!game.rivalEnabled) {
    const callout = $('#duel-round-callout');
    if (callout) callout.hidden = true;
    return;
  }
  const rival = game.rival || RIVAL_ROSTER[0];
  $('#duel-you-name').textContent = state.name;
  $('#duel-you-avatar').textContent = [...state.name][0] || 'ف';
  $('#duel-rival-name').textContent = rival.name;
  $('#duel-rival-avatar').textContent = rival.icon;
  $('#duel-you-score').textContent = game.score.toLocaleString('ar');
  $('#duel-rival-score').textContent = game.rivalScore.toLocaleString('ar');
  $('#duel-you-brief').textContent = game.correct.toLocaleString('ar') + ' إجابة صحيحة';
  $('#duel-rival-brief').textContent = turn ? (turn.rivalCorrect ? 'أصاب هذه الجولة' : 'أضاع هذه الجولة') : 'يترقّب إجابتك';
  $('#duel-round-label').textContent = (game.index + 1).toLocaleString('ar') + ' / ' + game.questions.length.toLocaleString('ar');
  const topScore = Math.max(1, game.score, game.rivalScore);
  $('#duel-you-meter').style.width = Math.round(game.score / topScore * 100) + '%';
  $('#duel-rival-meter').style.width = Math.round(game.rivalScore / topScore * 100) + '%';
  const difference = game.score - game.rivalScore;
  $('#duel-state').textContent = difference > 0 ? 'أنت في الصدارة' : difference < 0 ? 'الخصم يتقدّم' : 'تعادل';
  panel.classList.toggle('player-leading', difference > 0);
  panel.classList.toggle('rival-leading', difference < 0);
  const callout = $('#duel-round-callout');
  if (callout) {
    callout.hidden = !turn;
    if (turn) {
      callout.dataset.outcome = difference > 0 ? 'lead' : difference < 0 ? 'chase' : 'draw';
      $('#duel-round-icon').textContent = difference > 0 ? '♛' : difference < 0 ? '⚡' : '✦';
      $('#duel-round-title').textContent = difference > 0 ? 'تقدّمت في المواجهة!' : difference < 0 ? 'الخصم انتزع التقدّم' : 'التعادل مستمر!';
      $('#duel-round-detail').textContent = 'أنت +' + turn.playerPoints.toLocaleString('ar') + ' • ' + rival.name + ' +' + turn.rivalPoints.toLocaleString('ar');
    }
  }
}
function simulateRivalTurn(question) {
  if (!game?.rivalEnabled || !question) return null;
  const level = Math.max(1, Number(question.level) || 1);
  const accuracy = level === 1 ? 0.78 : level === 2 ? 0.66 : 0.54;
  const correct = Math.random() < accuracy;
  let points = 0;
  if (correct) {
    game.rivalCorrect += 1;
    game.rivalStreak += 1;
    points = calculateBattlePoints({ level, timeLeft: randomInt(7), streak: game.rivalStreak, round: game.index + 1, mode: game.mode }).points;
  } else {
    game.rivalStreak = 0;
  }
  game.rivalAnswers.push({ correct, points });
  game.rivalScore += points;
  return { correct, points };
}
function updateCampaignPowerups() {
  const panel = $('#campaign-powerups');
  if (!panel || !game || game.mode !== "campaign") return;
  const tools = game.powerups || (game.powerups = {fiftyUsed:false,timeUsed:false});
  const fifty = $('#powerup-fifty');
  const time = $('#powerup-time');
  $('#powerup-fifty-cost').textContent = tools.fiftyUsed ? "استُخدم" : "20 ◈";
  $('#powerup-time-cost').textContent = tools.timeUsed ? "استُخدم" : "10 ◈";
  fifty.disabled = game.submitted || tools.fiftyUsed || state.coins < 20;
  time.disabled = game.submitted || game.paused || tools.timeUsed || state.coins < 10 || game.timeLeft <= 0;
  fifty.classList.toggle('is-used', tools.fiftyUsed);
  time.classList.toggle('is-used', tools.timeUsed);
}
function useCampaignPowerup(kind) {
  if (!game || game.mode !== "campaign" || game.submitted) return;
  const tools = game.powerups || (game.powerups = {fiftyUsed:false,timeUsed:false});
  if (kind === "fifty") {
    if (tools.fiftyUsed) return;
    if (state.coins < 20) { showToast("تحتاج إلى 20 عملة. اربح النجوم في المراحل لتحصل عليها."); return; }
    const correct = game.questions[game.index].correct;
    const wrong = $('.answer-option').filter(button => Number(button.dataset.choice) !== correct && !button.hidden);
    if (wrong.length < 2) return;
    shuffle(wrong).slice(0,2).forEach(button => { button.hidden = true; button.setAttribute('aria-hidden','true'); });
    tools.fiftyUsed = true;
    state.coins -= 20;
    showToast("تم حذف إجابتين خاطئتين. بقيت لك محاولتان للاختيار.");
  } else if (kind === "time") {
    if (tools.timeUsed || game.paused || game.timeLeft <= 0) return;
    if (state.coins < 10) { showToast("تحتاج إلى 10 عملات للحصول على وقت إضافي."); return; }
    tools.timeUsed = true;
    state.coins -= 10;
    game.timeLeft += 10;
    game.deadline = Date.now() + game.timeLeft * 1000;
    $('#timer-value').textContent = String(game.timeLeft);
    $('#timer-chip').classList.remove('urgent');
    updateQuizTimerDial();
    showToast("أُضيفت 10 ثوانٍ إلى وقتك.");
  } else return;
  persist();
  updateCoinWallet();
  updateCampaignPowerups();
}
function tickTimer() {
  if (!game || game.submitted) return;
  game.timeLeft = Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000));
  $('#timer-value').textContent = String(game.timeLeft);
  updateQuizTimerDial();
  if (game.timeLeft <= 5) $('#timer-chip').classList.add('urgent');
  if (game.timeLeft <= 0) answerQuestion(-1, true);
}
function answerQuestion(choice, timedOut = false, confirmed = false) {
  if (!game || game.submitted) return;
  if (game.mode === 'millionaire' && !confirmed && !timedOut) {
    if (!Number.isInteger(choice) || choice < 0 || choice > 3) return;
    game.selectedChoice = choice;
    $$('.answer-option').forEach((button, index) => button.classList.toggle('is-selected', index === choice));
    const confirmButton = $('#confirm-millionaire-answer');
    confirmButton.hidden = false;
    confirmButton.textContent = 'تثبيت الإجابة ' + LETTERS[choice];
    renderMillionaireLifelines();
    return;
  }
  if (game.mode === 'millionaire' && !confirmed) return;
  const confirmButton = $('#confirm-millionaire-answer');
  if (confirmButton) confirmButton.hidden = true;
  game.submitted = true;
  renderMillionaireLifelines();
  clearInterval(timerHandle);
  const question = game.questions[game.index];
  const isCorrect = choice === question.correct;
  let points = 0;
  if (isCorrect) {
    game.correct += 1;
    game.streak += 1;
    const difficultyBonus = (question.level - 1) * 10;
    const speedBonus = Math.max(0, game.timeLeft) * 2;
    const comboBonus = Math.min(30, Math.max(0, game.streak - 1) * 5);
    const battlePoints = calculateBattlePoints({ level: question.level, timeLeft: game.timeLeft, streak: game.streak, round: game.index + 1, mode: game.mode });
    points = battlePoints.points;
    game.bestStreak = Math.max(game.bestStreak || 0, game.streak);
    game.score += points;
    playTone(game.streak >= 3 ? 'streak' : 'correct');
    hapticFeedback('success');
  } else {
    game.streak = 0;
    playTone('wrong');
    hapticFeedback('warning');
  }
  game.answers.push({ questionId: question.id, choice, correct: question.correct, isCorrect, points, timedOut });
  const rivalTurn = simulateRivalTurn(question);
  if (game.mode === "millionaire") {
    if (isCorrect) {
      game.millionairePrize = MILLIONAIRE_PRIZES[game.index] || game.millionairePrize;
      if (MILLIONAIRE_SAFE_STEPS.includes(game.index)) game.safePrize = game.millionairePrize;
    } else {
      game.failed = true;
      game.finalPrize = game.safePrize || 0;
    }
    renderPrizeLadder();
  }
  renderQuizStreak();
  renderArenaHUD();
  $$('.answer-option').forEach((button, index) => {
    button.disabled = true;
    if (index === question.correct) button.classList.add('correct');
    if (index === choice && !isCorrect) button.classList.add('wrong');
  });
  const feedback = $('#answer-feedback');
  feedback.hidden = false;
  feedback.classList.toggle('is-wrong', !isCorrect);
  $('#feedback-icon').textContent = isCorrect ? '✓' : '×';
  const streakMark = isCorrect && game.streak >= 3 ? ' • سلسلة ×' + (game.streak >= 7 ? '1.75' : game.streak >= 5 ? '1.5' : '1.25') : '';
  const showdownMark = isCorrect && isShowdownRound(game.index + 1, game.mode) ? ' • سؤال الحسم ×2' : '';
  $('#feedback-title').textContent = isCorrect ? ('إجابة صحيحة! +' + points + ' نقطة' + streakMark + showdownMark) : timedOut ? 'انتهى الوقت!' : 'ليست هذه الإجابة الصحيحة';
  $('#feedback-explanation').textContent = question.why;
  $('#feedback-reference').textContent = `المرجع: ${question.ref}`;
  $('#quiz-score').textContent = `${game.score.toLocaleString('ar')} نقطة`;
  if (rivalTurn) updateDuelArena({ playerCorrect: isCorrect, playerPoints: points, rivalCorrect: rivalTurn.correct, rivalPoints: rivalTurn.points });
  $('#streak-hint').textContent = game.streak >= 2 ? `أحسنت! ${game.streak} إجابات صحيحة متتالية` : 'ثبّت المعلومة وتابع التحدّي';
  $('#next-question').hidden = false;
  $('#next-question').textContent = game.mode === "millionaire" && game.failed ? "استلام الجائزة" : game.index === game.questions.length - 1 ? "عرض النتيجة" : "السؤال التالي";
  $('#timer-chip').classList.remove('urgent');
  updateCampaignPowerups();
}
function nextQuestion() {
  if (!game || !game.submitted) return;
  if (game.mode === "millionaire" && game.failed) { finishQuiz(); return; }
  if (game.index < game.questions.length - 1) {
    game.index += 1;
    renderQuestion();
    return;
  }
  finishQuiz();
}
function finishQuiz() {
  if (!game || game.finished) return;
  game.finished = true;
  clearInterval(timerHandle);
  clearTimeout(matchIntroHandle);
  $('#match-intro').hidden = true;
  const total = game.mode === "millionaire" ? game.index + 1 : game.questions.length;
  const playedQuestions = game.questions.slice(0, total);
  if (game.mode === "millionaire") game.finalPrize = game.correct === 15 && total === 15 ? 1000000 : (game.safePrize || 0);
  const accuracy = Math.round(game.correct / total * 100);
  const dailyBonus = game.mode === 'daily' && game.awardedDaily ? 100 : 0;
  const dailyMissionProgress = getDailyMissionState();
  dailyMissionProgress.correct = Math.min(999999, dailyMissionProgress.correct + game.correct);
  dailyMissionProgress.games = Math.min(999999, dailyMissionProgress.games + 1);
  const rivalWon = Boolean(game.rivalEnabled && game.score > game.rivalScore);
  if (rivalWon) dailyMissionProgress.wins = Math.min(999999, dailyMissionProgress.wins + 1);
  state.dailyMissions = dailyMissionProgress;
  let campaignResult = null;
  let campaignBonus = 0;
  let campaignCoinBonus = 0;
  if (game.mode === "campaign" && game.campaignStage) {
    const worldIndex = game.campaignStage.worldIndex;
    const stageIndex = game.campaignStage.stageIndex;
    const key = campaignStageKey(worldIndex, stageIndex);
    const previous = state.campaign[key] || {stars:0,bestCorrect:0,attempts:0};
    const earnedStars = getStageStars(game.correct, total);
    const bestStars = Math.max(previous.stars, earnedStars);
    const starsImproved = Math.max(0, bestStars - previous.stars);
    campaignBonus = starsImproved * 45;
    campaignCoinBonus = starsImproved * 30;
    state.coins = Math.min(999999, state.coins + campaignCoinBonus);
    state.campaign[key] = {
      stars:bestStars,
      bestCorrect:Math.max(previous.bestCorrect,game.correct),
      attempts:Math.min(999,previous.attempts+1)
    };
    campaignResult = {
      worldIndex,stageIndex,world:CAMPAIGN_WORLDS[worldIndex],
      stage:CAMPAIGN_WORLDS[worldIndex].stages[stageIndex],
      earnedStars,bestStars,passed:earnedStars>=1
    };
  }
  const xpGain = Math.max(8, Math.round(game.score * .55) + game.correct * 8) + dailyBonus + campaignBonus;
  const roundCoins = Math.min(60, 5 + Math.floor(game.correct * 1.5) + (rivalWon ? 12 : 0) + ((game.bestStreak || 0) >= 5 ? 8 : 0));
  const today = localDateKey();
  const oldDate = state.lastPlayed;
  if (oldDate !== today) state.streak = oldDate === yesterdayKey() ? state.streak + 1 : 1;
  state.lastPlayed = today;
  state.games += 1;
  state.correct += game.correct;
  state.xp += xpGain;
  state.coins = Math.min(999999, state.coins + roundCoins);
  state.bestScore = Math.max(state.bestScore, game.score);
  if (game.mode === 'daily' && game.awardedDaily) state.dailyClaimed = today;
  playedQuestions.forEach((question, index) => {
    const answer = game.answers[index];
    if (!answer || answer.isCorrect) return;
    const selectedAnswer = answer.choice >= 0 ? question.a[answer.choice] : 'انتهى الوقت دون إجابة';
    const saved = state.mistakes.find(item => item.questionId === question.id);
    if (saved) {
      saved.selectedAnswer = selectedAnswer;
      saved.lastMissed = today;
      saved.misses += 1;
    } else {
      state.mistakes.unshift({ questionId: question.id, selectedAnswer, lastMissed: today, misses: 1 });
    }
  });
  state.mistakes = state.mistakes.slice(0, 100);
  const record = {
    date: today, category: game.category, mode: game.mode,
    score: game.score, correct: game.correct, total,
    accuracy, xp: xpGain
  };
  state.history.unshift(record);
  state.history = state.history.slice(0, 30);
  evaluateAchievements();
  persist();
  updateCoinWallet();
  if (campaignResult) {
    const starLine = "★".repeat(campaignResult.earnedStars) + "☆".repeat(3-campaignResult.earnedStars);
    let unlockMessage = "";
    if (!campaignResult.passed) unlockMessage = "تحتاج إلى 4 إجابات صحيحة من 6 لاجتياز البوابة. أفضل نتيجة محفوظة ولا تضيع محاولاتك السابقة.";
    else if (campaignResult.stageIndex < 2) unlockMessage = "فتحت البوابة التالية: " + campaignResult.world.stages[campaignResult.stageIndex+1].title + ".";
    else if (campaignResult.worldIndex < CAMPAIGN_WORLDS.length-1) unlockMessage = "أكملت الميدان! فُتحت بوابة " + CAMPAIGN_WORLDS[campaignResult.worldIndex+1].title + ".";
    else unlockMessage = "أنهيت جميع ميادين الحملة. أصبحت فارس المعرفة!";
    if (campaignBonus > 0) unlockMessage += " +" + campaignBonus + " خبرة و +" + campaignCoinBonus + " عملة مكافأة.";
    $("#result-kicker").textContent = campaignResult.world.title + " • المرحلة " + (campaignResult.stageIndex+1);
    $("#result-title").textContent = !campaignResult.passed ? "حاول من جديد يا فارس" : campaignResult.earnedStars===3 ? "ثلاث نجوم! إنجاز أسطوري" : "اجتزت البوابة!";
    $("#result-subtitle").textContent = starLine + " • " + campaignResult.earnedStars + " من 3 نجوم في هذه المحاولة";
    $("#result-medal-icon").textContent = campaignResult.earnedStars===3 ? "♛" : campaignResult.earnedStars>0 ? "★" : "↻";
    $("#result-message").textContent = unlockMessage;
    const next = getNextAvailableStage(state.campaign);
    const allComplete = getCampaignStats(state.campaign).completedStages === getCampaignStats(state.campaign).totalStages;
    $("#result-continue").hidden = !campaignResult.passed;
    $("#result-continue").textContent = (allComplete ? "أعد الاختبار الأخير" : "افتح المرحلة التالية") + " ←";
  } else {
    $("#result-kicker").textContent = game.correct===total ? "إنجاز استثنائي" : "أحسنت يا فارس";
    $("#result-title").textContent = game.correct===total ? "الفارس الكامل!" : accuracy>=70 ? "أداء مشرّف!" : accuracy>=40 ? "تقدّم جميل!" : "بداية الطريق!";
    $("#result-subtitle").textContent = game.mode==="daily" ? "أتممت مهمة اليوم، وعد غداً لتحدٍ جديد." : "كل جولة تزيدك معرفة وخبرة.";
    $("#result-medal-icon").textContent = accuracy===100 ? "♛" : accuracy>=70 ? "★" : "✦";
    $("#result-message").textContent = game.mode==="daily" && game.awardedDaily ? "حصلت على مكافأة مهمة اليوم. نراك غداً!" : accuracy>=70 ? "ممتاز! واصل التعلّم ولا تتوقف عن اكتشاف الجديد." : "راجع الشروحات، فالمعرفة تزداد بالمراجعة والممارسة.";
    $("#result-continue").hidden = true;
  }
  if (game.mode === "millionaire") {
    const topPrize = game.finalPrize === 1000000;
    $("#result-kicker").textContent = "التحدّي الذهبي • الاستوديو الرئيسي";
    $("#result-title").textContent = topPrize ? "بلغت القمّة!" : game.finalPrize > 0 ? "حافظت على جائزة الأمان!" : "انتهت الجولة، والمحاولة القادمة أقوى!";
    $("#result-subtitle").textContent = topPrize ? "أجبت عن الأسئلة الخمسة عشر ووصلت إلى الجائزة الكبرى." : "توقفت عند السؤال " + total.toLocaleString('ar') + " من 15. راجع إجابتك وحاول مجدداً.";
    $("#result-medal-icon").textContent = topPrize ? "♛" : game.finalPrize > 0 ? "★" : "✦";
    $("#result-message").textContent = topPrize ? "إنجاز استثنائي! لقد أكملت سلّم التحدّي كاملاً." : game.finalPrize > 0 ? "نقطة الأمان حفظت لك هذه الجائزة الافتراضية." : "اجتز السؤال الخامس لفتح أول نقطة أمان، ثم السؤال العاشر لرفعها.";
    $("#millionaire-result").hidden = false;
    $("#millionaire-result-value").textContent = game.finalPrize.toLocaleString('en-US');
    $("#millionaire-result-note").textContent = topPrize ? "الجائزة الكبرى • 15 من 15" : game.finalPrize > 0 ? "آخر نقطة أمان تم بلوغها" : "لم تصل إلى نقطة الأمان الأولى بعد";
  } else {
    $("#millionaire-result").hidden = true;
  }
  const performance = accuracy >= 90
    ? { key: 'legend', label: 'أسطورة الميدان' }
    : accuracy >= 70
      ? { key: 'gold', label: 'فارس ذهبي' }
      : accuracy >= 50
        ? { key: 'rising', label: 'فارس صاعد' }
        : { key: 'comeback', label: 'العودة أقوى' };
  const performanceBadge = $('#result-performance');
  if (performanceBadge) {
    performanceBadge.textContent = performance.label;
    performanceBadge.dataset.performance = performance.key;
  }
  document.body.dataset.performance = performance.key;
  $('#result-score').textContent = game.score.toLocaleString('ar');
  $('#result-correct').textContent = `${game.correct}/${total}`;
  $('#result-accuracy').textContent = `${accuracy}%`;
  $('#result-xp').textContent = `+${xpGain}`;
  $('#result-coins').textContent = '+' + roundCoins.toLocaleString('ar');
  $('#result-loot-note').textContent = rivalWon ? 'مكافأة الفوز • تشمل مكافأة الأداء' : 'مكافأة الأداء والمشاركة';
  $('#review-count').textContent = `${total} أسئلة`;
  $('#review-list').innerHTML = playedQuestions.map((question, index) => {
    const answer = game.answers[index];
    return `<article class="review-item"><span class="review-status ${answer?.isCorrect ? '' : 'bad'}">${answer?.isCorrect ? '✓' : '×'}</span><div><strong>${escapeHTML(question.q)}</strong><small>الإجابة الصحيحة: ${escapeHTML(question.a[question.correct])}</small></div><span class="review-result ${answer?.isCorrect ? '' : 'bad'}">${answer?.isCorrect ? `+${answer.points}` : 'لم تُصب'}</span></article>`;
  }).join('');
  const resultDuel = $('#result-duel');
  if (resultDuel && game.rivalEnabled) {
    const difference = game.score - game.rivalScore;
    resultDuel.hidden = false;
    resultDuel.dataset.outcome = difference > 0 ? 'win' : difference < 0 ? 'loss' : 'draw';
    $('#result-duel-title').textContent = difference > 0 ? 'فزت بالمواجهة!' : difference < 0 ? 'الخصم فاز هذه المرة' : 'انتهت المواجهة بالتعادل';
    $('#result-duel-player').textContent = game.score.toLocaleString('ar');
    $('#result-duel-rival').textContent = game.rivalScore.toLocaleString('ar');
    $('#result-duel-subtitle').textContent = state.name + ' ضد ' + (game.rival?.name || 'الخصم') + ' • ' + game.correct.toLocaleString('ar') + ' إجابة صحيحة مقابل ' + game.rivalCorrect.toLocaleString('ar');
  } else if (resultDuel) {
    resultDuel.hidden = true;
  }
  renderDailyMissions();
  const previousLevel = levelFor(state.xp - xpGain);
  const newLevel = levelFor(state.xp);
  setScreen('result');
  if (newLevel > previousLevel) { showToast(`مبروك! وصلت إلى المستوى ${newLevel}`); playTone('victory'); hapticFeedback('success'); }
  else if (rivalWon) playTone('victory');
  if (game.mode !== "campaign") game.lastConfig = { category: game.category, mode: game.mode };
}
function pauseQuizTimer() {
  if (!game || game.submitted || game.paused) return;
  if (game.introActive) {
    clearTimeout(matchIntroHandle);
    matchIntroHandle = null;
    game.introActive = false;
    game.paused = true;
    $('#match-intro').hidden = true;
    return;
  }
  if (game.mode === "millionaire") return;
  game.timeLeft = Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000));
  clearInterval(timerHandle);
  timerHandle = null;
  game.paused = true;
}
function resumeQuizTimer() {
  if (!game || game.submitted || !game.paused || !$('#modal-backdrop').hidden) return;
  game.paused = false;
  if (game.mode === "millionaire") return;
  game.deadline = Date.now() + Math.max(0, game.timeLeft) * 1000;
  clearInterval(timerHandle);
  timerHandle = setInterval(tickTimer, 200);
}
function quitQuiz() {
  if (!game) { setScreen('home'); return; }
  pauseQuizTimer();
  showModal({ kicker:'إنهاء الجولة', title:'هل تريد مغادرة التحدّي؟', description:'لن تُحتسب هذه الجولة ضمن إنجازاتك إذا غادرت الآن.', content:`<div class="modal-actions"><button class="btn btn-gold btn-full" data-action="confirm-quit">غادر الجولة</button><button class="btn btn-ghost btn-full" data-action="resume-quiz">أكمل اللعب</button></div>` });
}
function retryQuiz() {
  const config = game?.lastConfig || { category:'all', mode:'classic' };
  if (config.mode === "campaign") {
    startCampaignStage(config.worldIndex, config.stageIndex);
    return;
  }
  startQuiz(config.category, config.mode, config.count);
}
function renderProfile() {
  const level = levelFor(state.xp);
  $('#profile-avatar').textContent = [...state.name][0] || 'ف';
  $('#profile-rank').textContent = rankFor(level);
  $('#profile-name').textContent = state.name;
  $('#profile-level-text').textContent = `المستوى ${level} • ${state.xp.toLocaleString('ar')} نقطة خبرة`;
  $('#profile-games').textContent = state.games.toLocaleString('ar');
  $('#profile-correct').textContent = state.correct.toLocaleString('ar');
  $('#profile-best').textContent = state.bestScore.toLocaleString('ar');
  $('#profile-streak').textContent = ((state.lastPlayed === localDateKey() || state.lastPlayed === yesterdayKey()) ? state.streak : 0).toLocaleString('ar');
  $('#profile-sound-toggle').setAttribute('aria-checked', String(state.sound));
  $('#profile-haptics-toggle').setAttribute('aria-checked', String(state.haptics));
  $('#all-achievements').innerHTML = ACHIEVEMENTS.map(item => `<article class="achievement-item ${unlocked(item.id) ? '' : 'locked'}"><span class="achievement-icon">${item.icon}</span><div><strong>${escapeHTML(item.title)}</strong><small>${unlocked(item.id) ? 'تم الفتح' : escapeHTML(item.detail)}</small></div></article>`).join('');
  $('#history-list').innerHTML = state.history.length ? state.history.slice(0, 10).map(item => {
    const cat = CATEGORY_MAP[item.category];
    const dateLabel = item.date === localDateKey() ? 'اليوم' : item.date;
    return `<article class="history-row"><span class="history-symbol">${cat?.icon || '✧'}</span><div class="history-copy"><strong>${escapeHTML(cat?.name || 'كل المجالات')}</strong><small>${escapeHTML(dateLabel)} • ${item.correct}/${item.total} صحيحة</small></div><span class="history-score">${item.score}</span></article>`;
  }).join('') : '<div class="empty-state">لم تبدأ أي جولة بعد. أول تحدٍّ ينتظرك!</div>';
}
function renderReview() {
  const mistakes = state.mistakes
    .map(item => ({ ...item, question: QUESTIONS.find(question => question.id === item.questionId) }))
    .filter(item => item.question)
    .sort((a, b) => b.lastMissed.localeCompare(a.lastMissed));
  const favorites = state.favorites
    .map(questionId => QUESTIONS.find(question => question.id === questionId))
    .filter(Boolean);
  const showingFavorites = reviewMode === 'favorites';
  $('#review-mistakes-count').textContent = mistakes.length.toLocaleString('ar');
  $('#review-favorites-count').textContent = favorites.length.toLocaleString('ar');
  $('[data-tab="mistakes"]').classList.toggle('active', !showingFavorites);
  $('[data-tab="mistakes"]').setAttribute('aria-pressed', String(!showingFavorites));
  $('[data-tab="favorites"]').classList.toggle('active', showingFavorites);
  $('[data-tab="favorites"]').setAttribute('aria-pressed', String(showingFavorites));
  $('#review-summary-label').textContent = showingFavorites ? 'أسئلة محفوظة للعودة إليها' : 'أسئلة تنتظر المراجعة';
  const items = showingFavorites ? favorites : mistakes;
  $('#review-notebook-count').textContent = items.length.toLocaleString('ar');
  if (showingFavorites) {
    $('#review-deck').innerHTML = favorites.length ? favorites.map(question => {
      const category = CATEGORY_MAP[question.category]?.name || 'ميدان المعرفة';
      const level = ['سهل', 'متوسط', 'متقدّم'][Math.min(2, Math.max(0, question.level - 1))];
      return `
        <article class="saved-question-card">
          <div class="mistake-card-top"><span class="pill pill-gold">${escapeHTML(category)}</span><small>مستوى ${level}</small></div>
          <h3>${escapeHTML(question.q)}</h3>
          <div class="mistake-answer right"><span>الإجابة الصحيحة</span><strong>${escapeHTML(question.a[question.correct])}</strong></div>
          <p>${escapeHTML(question.why)}</p>
          <small class="mistake-reference">المرجع: ${escapeHTML(question.ref)}</small>
          <button class="btn btn-outline btn-full" data-action="remove-bookmark" data-question-id="${escapeHTML(question.id)}">إزالة من المحفوظات</button>
        </article>`;
    }).join('') : '<div class="empty-state" role="status"><strong>لا توجد أسئلة محفوظة بعد</strong><p>أثناء أي مسابقة اضغط «احفظ السؤال» للعودة إليه في أي وقت.</p></div>';
    return;
  }
  $('#review-deck').innerHTML = mistakes.length ? mistakes.map(item => {
    const question = item.question;
    const category = CATEGORY_MAP[question.category]?.name || 'ميدان المعرفة';
    return `
      <article class="mistake-card">
        <div class="mistake-card-top"><span class="pill pill-gold">${escapeHTML(category)}</span><small>تكررت ${item.misses.toLocaleString('ar')} مرة</small></div>
        <h3>${escapeHTML(question.q)}</h3>
        <div class="mistake-answer wrong"><span>إجابتك السابقة</span><strong>${escapeHTML(item.selectedAnswer)}</strong></div>
        <div class="mistake-answer right"><span>الإجابة الصحيحة</span><strong>${escapeHTML(question.a[question.correct])}</strong></div>
        <p>${escapeHTML(question.why)}</p>
        <small class="mistake-reference">المرجع: ${escapeHTML(question.ref)}</small>
        <button class="btn btn-outline btn-full" data-action="master-mistake" data-question-id="${escapeHTML(question.id)}">أتقنت هذا السؤال ✓</button>
      </article>`;
  }).join('') : '<div class="empty-state" role="status"><strong>دفتر المراجعة فارغ الآن</strong><p>أكمل المسابقات، وستُضاف الأسئلة التي تحتاج إلى مراجعتها هنا تلقائيًا.</p><button class="btn btn-gold" data-action="start-mixed">ابدأ مسابقة جديدة</button></div>';
}
function renderBookmarkButton(questionId) {
  const button = $('#bookmark-question');
  if (!button) return;
  const saved = state.favorites.includes(questionId);
  button.dataset.questionId = questionId;
  button.setAttribute('aria-pressed', String(saved));
  button.innerHTML = `<span aria-hidden="true">${saved ? '★' : '☆'}</span><span>${saved ? 'محفوظ في قائمتك' : 'احفظ السؤال'}</span>`;
  button.title = saved ? 'إزالة السؤال من المحفوظات' : 'حفظ السؤال للعودة إليه';
}
function toggleQuestionBookmark(questionId) {
  const question = QUESTIONS.find(item => item.id === questionId);
  if (!question) return;
  const saved = state.favorites.includes(questionId);
  state.favorites = saved
    ? state.favorites.filter(id => id !== questionId)
    : [questionId, ...state.favorites].slice(0, 100);
  persist();
  renderBookmarkButton(game?.questions[game.index]?.id || questionId);
  showToast(saved ? 'أزلنا السؤال من محفوظاتك.' : 'حُفظ السؤال. ستجده في دفتر المراجعة.');
  if ($('#screen-review').classList.contains('active')) renderReview();
}
function removeQuestionBookmark(questionId) {
  if (!state.favorites.includes(questionId)) return;
  state.favorites = state.favorites.filter(id => id !== questionId);
  persist();
  renderReview();
  showToast('تمت إزالة السؤال من المحفوظات.');
}
function masterMistake(questionId) {
  const before = state.mistakes.length;
  state.mistakes = state.mistakes.filter(item => item.questionId !== questionId);
  if (state.mistakes.length === before) return;
  persist();
  renderReview();
  renderHome();
  showToast('أحسنت! أزلنا السؤال من دفتر المراجعة.');
}

function showModal({ kicker='إعدادات الحساب', title='اسم الفارس', description='اختر اسماً يظهر في سجلّك وميدان المسابقات.', content=null } = {}) {
  $('#modal-kicker').textContent = kicker;
  $('#modal-title').textContent = title;
  $('#modal-description').textContent = description;
  $('#modal-content').innerHTML = content || `<label for="modal-name">اسم اللاعب</label><input id="modal-name" maxlength="18" placeholder="مثال: فارس المعرفة" value="${escapeHTML(state.name)}"><button class="btn btn-gold btn-full" data-action="save-name">حفظ الاسم</button>`;
  $('#modal-backdrop').hidden = false;
  const input = $('#modal-content input');
  if (input) setTimeout(() => input.focus(), 50);
}
function closeModal() {
  $('#modal-backdrop').hidden = true;
  resumeQuizTimer();
}
function saveName() {
  const input = $('#modal-name');
  const value = cleanName(input?.value || state.name);
  state.name = value;
  persist(); closeModal(); renderHome(); renderProfile(); showToast(`أهلاً بك يا ${value}`);
}
function toggleSound() {
  state.sound = !state.sound;
  persist();
  $('#sound-icon').textContent = state.sound ? '♪' : '♫̸';
  $('#profile-sound-toggle').setAttribute('aria-checked', String(state.sound));
  showToast(state.sound ? 'تم تشغيل المؤثرات الصوتية' : 'تم إيقاف المؤثرات الصوتية');
}
function toggleHaptics() {
  state.haptics = !state.haptics;
  persist();
  $('#profile-haptics-toggle').setAttribute('aria-checked', String(state.haptics));
  showToast(state.haptics ? 'تم تشغيل الاستجابة اللمسية' : 'تم إيقاف الاستجابة اللمسية');
}
function clearHistory() {
  state.history = [];
  persist(); renderProfile(); renderAchievementStrip(); showToast('تم مسح سجل الجولات على هذا الجهاز.');
}
function showFirebaseSettings() {
  let cfg = {};
  try { cfg = JSON.parse(localStorage.getItem(FIREBASE_KEY) || '{}'); } catch { cfg = {}; }
  showModal({
    kicker:'إعداد الاتصال المباشر', title:'ربط Firebase',
    description:'أدخل بيانات تطبيق الويب من مشروع Firebase لتمكين الغرف بين أجهزة مختلفة.',
    content:`
      <label for="fb-api-key">Web API Key</label><input id="fb-api-key" autocomplete="off" placeholder="AIza…" value="${escapeHTML(cfg.apiKey || '')}">
      <label for="fb-project-id">Project ID</label><input id="fb-project-id" autocomplete="off" placeholder="your-project-id" value="${escapeHTML(cfg.projectId || '')}">
      <label for="fb-app-id">App ID</label><input id="fb-app-id" autocomplete="off" placeholder="1:…:web:…" value="${escapeHTML(cfg.appId || '')}">
      <label for="fb-db-url">Realtime Database URL</label><input id="fb-db-url" autocomplete="url" placeholder="https://your-project-default-rtdb.firebaseio.com" value="${escapeHTML(cfg.databaseURL || '')}">
      <button class="btn btn-gold btn-full" data-action="save-firebase">حفظ البيانات واختبار الاتصال</button>
      <div class="modal-help">هذه البيانات تخص إعداد تطبيق الويب وليست كلمة مرور. لا تضع مفاتيح خدمة Admin أو أي مفاتيح سرّية هنا. يجب تفعيل تسجيل الدخول المجهول وقاعدة Realtime Database وقواعد الحماية المرفقة مع المشروع.</div>`
  });
}
async function saveFirebaseSettings() {
  const config = {
    apiKey: $('#fb-api-key')?.value.trim(),
    projectId: $('#fb-project-id')?.value.trim(),
    appId: $('#fb-app-id')?.value.trim(),
    databaseURL: $('#fb-db-url')?.value.trim()
  };
  if (!config.apiKey || !config.projectId || !config.appId || !/^https:\/\//i.test(config.databaseURL || '')) {
    showToast('أكمل الحقول الأربعة وتأكد من رابط قاعدة البيانات.'); return;
  }
  localStorage.setItem(FIREBASE_KEY, JSON.stringify(config));
  try {
    const connection = await connectFirebase(true);
    await connection.sdk.get(connection.sdk.ref(connection.db, 'rooms'));
    closeModal(); showToast('تم الاتصال بـ Firebase وقاعدة البيانات بنجاح. يمكنك إنشاء غرفة الآن.');
  } catch (error) {
    showToast(firebaseErrorMessage(error));
  }
}
function firebaseErrorMessage(error) {
  const code = String(error?.code || error?.message || '').toLowerCase();
  if (code.includes('operation-not-allowed') || code.includes('operation_not_allowed')) return 'فعّل تسجيل الدخول المجهول (Anonymous) في Firebase Authentication.';
  if (code.includes('permission-denied') || code.includes('permission_denied')) return 'راجع قواعد Realtime Database وصلاحيات الغرف.';
  if (code.includes('invalid-api-key') || code.includes('invalid_api_key')) return 'مفتاح Web API Key غير صحيح.';
  if (code.includes('network') || code.includes('fetch')) return 'تعذّر الاتصال. تحقق من الإنترنت ورابط قاعدة البيانات.';
  if (code.includes('configuration-not-found') || code.includes('configuration_not_found')) return 'راجع إعدادات Firebase وتفعيل تسجيل الدخول المجهول.';
  if (code.includes('room_code_unavailable')) return 'تعذّر إنشاء رمز فريد للغرفة. حاول مرة أخرى.';
  return 'لم يكتمل الاتصال. راجع إعدادات Firebase وقواعد قاعدة البيانات.';
}
async function connectFirebase(force = false) {
  if (!force && firebaseDb && firebaseAuth?.currentUser && firebaseSdk) return { db: firebaseDb, auth: firebaseAuth, sdk: firebaseSdk };
  let config;
  try { config = JSON.parse(localStorage.getItem(FIREBASE_KEY) || 'null'); } catch { config = null; }
  if (!config?.apiKey || !config?.projectId || !config?.appId || !config?.databaseURL) throw new Error('FIREBASE_NOT_CONFIGURED');
  const version = '13.5.0';
  const [appSdk, authSdk, dbSdk] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${version}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${version}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${version}/firebase-database.js`)
  ]);
  const name = `fursan-almarifa-${config.projectId}`;
  const existing = appSdk.getApps().find(app => app.name === name);
  if (force && existing) await appSdk.deleteApp(existing);
  const current = force ? null : existing;
  firebaseApp = current || appSdk.initializeApp({ ...config, authDomain: `${config.projectId}.firebaseapp.com` }, name);
  firebaseAuth = authSdk.getAuth(firebaseApp);
  firebaseDb = dbSdk.getDatabase(firebaseApp, config.databaseURL);
  if (!firebaseAuth.currentUser) await authSdk.signInAnonymously(firebaseAuth);
  firebaseSdk = { ...dbSdk, ...authSdk };
  return { db: firebaseDb, auth: firebaseAuth, sdk: firebaseSdk };
}
function roomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  if (window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(6);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => chars[byte & 31]).join('');
  }
  return Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join('');
}
function showRoomPanel() {
  $('#room-setup-grid').hidden = true;
  $('.room-config-note').hidden = true;
  $('#room-panel').hidden = false;
  if (!$('#screen-rooms').classList.contains('active')) setScreen('rooms');
}
function renderRoomTeamLobby(room, players) {
  const currentTeam = getRoomTeam(room.players?.[roomSession.uid], players.findIndex(player => player.uid === roomSession.uid));
  $('#room-player-list').innerHTML = ROOM_TEAM_IDS.map(teamId => {
    const meta = ROOM_TEAM_META[teamId];
    const members = players.filter(player => player.team === teamId);
    const mine = members.some(player => player.uid === roomSession.uid);
    const membersHtml = members.length
      ? members.map(player => '<div class="room-team-member' + (player.uid === roomSession.uid ? ' is-you' : '') + '">' +
          '<span class="room-team-member-avatar">' + escapeHTML([...cleanName(player.name)][0] || 'ف') + '</span>' +
          '<span class="room-team-member-name"><strong>' + escapeHTML(player.name) + '</strong>' +
          (player.uid === room.hostUid ? '<small>قائد الغرفة</small>' : player.uid === roomSession.uid ? '<small>أنت</small>' : '') +
          '</span><span class="room-team-ready">' + (player.ready ? '✓ جاهز' : 'ينتظر') + '</span></div>').join('')
      : '<div class="room-team-empty">بانتظار أول فارس في هذا الفريق</div>';
    const control = room.status === 'lobby'
      ? (mine
          ? '<div class="room-team-current">أنت ضمن هذا الفريق <span>✓</span></div>'
          : '<button class="room-team-join" type="button" data-action="select-room-team" data-team="' + teamId + '"' + (members.length >= 4 ? ' disabled' : '') + '>انضم إلى الفريق <span>←</span></button>')
      : '';
    return '<section class="room-team-card" data-team="' + teamId + '">' +
      '<div class="room-team-card-head"><span class="room-team-mascot">' + meta.mascot + '</span><span><strong>فريق ' + meta.name + '</strong><small>' + meta.slogan + '</small></span>' +
      '<b class="room-team-count">' + members.length + '/4</b></div>' +
      '<div class="room-team-roster">' + membersHtml + '</div>' + control + '</section>';
  }).join('');
  $('#room-player-list').dataset.currentTeam = currentTeam;
}
function renderRoomScoreboard(room, final = false) {
  const board = $('#room-team-scoreboard');
  if (!board) return;
  const teams = calculateRoomTeamStats(room, QUESTIONS);
  const totalPoints = teams.reduce((sum, team) => sum + team.points, 0);
  board.innerHTML = '<div class="room-scoreboard-heading"><span>' + (final ? '🏆 النتيجة النهائية' : '⚔️ المواجهة المباشرة') + '</span><small>' + (final ? 'حصيلة الفريقين' : 'النقاط تتحدّث مع كل إجابة') + '</small></div>' +
    '<div class="room-scoreboard-teams">' + teams.map(team => {
      const share = totalPoints ? Math.round(team.points / totalPoints * 100) : 50;
      return '<article class="room-score-team" data-team="' + team.id + '">' +
        '<div class="room-score-team-top"><span class="room-score-mascot">' + team.mascot + '</span><span class="room-score-team-name">فريق ' + team.name + '</span>' +
        '<strong class="room-score-points">' + team.points.toLocaleString('ar') + '<small> نقطة</small></strong></div>' +
        '<div class="room-score-meter" role="progressbar" aria-label="نسبة نقاط فريق ' + team.name + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + share + '"><span style="width:' + share + '%"></span></div>' +
        '<div class="room-score-team-meta"><span>' + team.correct.toLocaleString('ar') + ' صحيحة</span><span>' + team.answered.toLocaleString('ar') + ' إجابة</span><span>' + team.players.length.toLocaleString('ar') + ' فرسان</span></div></article>';
    }).join('<div class="room-score-vs">VS</div>') + '</div>';
  board.hidden = false;
}
function displayRoom(room) {
  if (!roomSession || !room) return;
  roomSession.data = room;
  showRoomPanel();
  const isHost = room.hostUid === roomSession.uid;
  const players = Object.entries(room.players || {}).map(([uid, player], index) => ({
    uid, ...(player || {}), team: getRoomTeam(player, index)
  }));
  const teams = calculateRoomTeamStats(room, QUESTIONS);
  const hasBothTeams = teams.every(team => team.players.length > 0);
  const allReady = players.length > 0 && players.every(player => player.ready);
  $('#room-code-display').textContent = roomSession.code;
  $('#room-panel-title').textContent = room.status === 'lobby' ? 'تشكيل الفريقين' : room.status === 'playing' ? 'المواجهة الحيّة' : 'تتويج الأبطال';
  $('#room-state-label').textContent = room.status === 'lobby' ? 'مرحلة تجهيز الفرق' : room.status === 'playing' ? 'المعركة جارية الآن' : 'انتهت المواجهة';
  $('#room-player-count').textContent = players.length.toLocaleString('ar') + ' / 8';
  renderRoomTeamLobby(room, players);
  $('#room-player-list').hidden = room.status !== 'lobby';
  $('#room-team-scoreboard').hidden = room.status === 'lobby';
  if (room.status !== 'lobby') renderRoomScoreboard(room, room.status === 'finished');
  $('#room-ready-button').hidden = room.status !== 'lobby';
  $('#room-ready-button').textContent = room.players?.[roomSession.uid]?.ready ? 'أنا جاهز للقتال ✓' : 'أنا جاهز';
  $('#room-start-button').hidden = room.status !== 'lobby' || !isHost;
  $('#room-start-button').disabled = players.length < 2 || !hasBothTeams || !allReady;
  $('.room-panel-actions').hidden = room.status !== 'lobby';
  $('#room-game-area').hidden = room.status === 'lobby';
  if (room.status !== 'playing') { clearInterval(roomTicker); roomTicker = null; }
  if (room.status === 'lobby') {
    $('#room-status').textContent = !hasBothTeams
      ? 'وزّع الفرسان على الفريقين؛ يجب أن يضم كل فريق لاعباً واحداً على الأقل.'
      : !allReady
        ? 'اكتمل الفريقان. على كل فارس تأكيد الجاهزية قبل انطلاق المواجهة.'
        : isHost ? 'الفريقان جاهزان! افتح المواجهة عندما تريد.' : 'تم تشكيل الفريقين. استعد للمواجهة!';
    $('#room-start-button').textContent = 'ابدأ المعركة ⚔';
  } else if (room.status === 'playing') {
    renderRoomQuestion(room, isHost);
  } else if (room.status === 'finished') {
    renderRoomResults(room);
  }
}
async function createRoom() {
  const button = $('[data-action="create-room"]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    const name = cleanName($('#room-name').value || state.name);
    const category = $('#room-category').value || 'all';
    const connection = await connectFirebase();
    const { ref, get, set, onValue, onDisconnect } = connection.sdk;
    let code = '';
    let available = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = roomCode();
      const current = await get(ref(connection.db, `rooms/${candidate}`));
      if (!current.exists()) { code = candidate; available = true; break; }
    }
    if (!available) throw new Error('ROOM_CODE_UNAVAILABLE');
    const uid = connection.auth.currentUser.uid;
    const roomRef = ref(connection.db, `rooms/${code}`);
    const roomData = {
      hostUid: uid, status: 'lobby', category, createdAt: connection.sdk.serverTimestamp(),
      players: { [uid]: { name, team: 'falcons', ready: true, joinedAt: connection.sdk.serverTimestamp() } },
      match: null, answers: null
    };
    await set(roomRef, roomData);
    roomSession = { code, uid, isHost: true, ref: roomRef, db: connection.db, sdk: connection.sdk, unsubscribe: null, data: roomData, playerName: name };
    roomSession.unsubscribe = onValue(roomRef, snapshot => { if (snapshot.exists()) displayRoom(snapshot.val()); else leaveRoomUI('أُغلقت الغرفة.'); });
    try { await onDisconnect(roomRef).remove(); } catch { /* Host room cleanup is best effort. */ }
    showToast('تم إنشاء الغرفة. شارك الرمز مع أصدقائك.');
  } catch (error) {
    if (String(error?.message).includes('FIREBASE_NOT_CONFIGURED')) showFirebaseSettings();
    else showToast(firebaseErrorMessage(error));
  } finally {
    if (button) button.disabled = false;
  }
}
async function joinRoom() {
  const button = $('[data-action="join-room"]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    const code = ($('#join-code').value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const name = cleanName($('#join-name').value || state.name);
    if (!/^[A-Z0-9]{6}$/.test(code)) { showToast('أدخل رمز غرفة صحيحاً من 6 أحرف.'); return; }
    const connection = await connectFirebase();
    const { ref, get, set, onValue, onDisconnect } = connection.sdk;
    const uid = connection.auth.currentUser.uid;
    const roomRef = ref(connection.db, `rooms/${code}`);
    const snapshot = await get(roomRef);
    if (!snapshot.exists()) { showToast('لم نعثر على غرفة بهذا الرمز.'); return; }
    const room = snapshot.val();
    if (room.status !== 'lobby') { showToast('هذه الغرفة بدأت المسابقة أو انتهت.'); return; }
    const players = Object.keys(room.players || {});
    if (!room.players?.[uid] && players.length >= 8) { showToast('الغرفة مكتملة (8 فرسان).'); return; }
    const selectedTeam = room.players?.[uid]?.team || chooseRoomTeam(room.players || {}, uid);
    await set(ref(connection.db, `rooms/${code}/players/${uid}`), { name, team: selectedTeam, ready: true, joinedAt: connection.sdk.serverTimestamp() });
    roomSession = { code, uid, isHost: room.hostUid === uid, ref: roomRef, db: connection.db, sdk: connection.sdk, unsubscribe: null, data: room, playerName: name };
    roomSession.unsubscribe = onValue(roomRef, next => { if (next.exists()) displayRoom(next.val()); else leaveRoomUI('أُغلقت الغرفة.'); });
    try { await onDisconnect(ref(connection.db, `rooms/${code}/players/${uid}`)).remove(); } catch { /* Presence cleanup is best effort. */ }
    showToast('مرحباً بك في ميدان الفرسان.');
  } catch (error) {
    if (String(error?.message).includes('FIREBASE_NOT_CONFIGURED')) showFirebaseSettings();
    else showToast(firebaseErrorMessage(error));
  } finally {
    if (button) button.disabled = false;
  }
}
async function selectRoomTeam(teamId) {
  if (!roomSession || !ROOM_TEAM_IDS.includes(teamId) || roomSession.data?.status !== 'lobby') return;
  const current = roomSession.data.players?.[roomSession.uid];
  if (!current) return;
  if (getRoomTeam(current) === teamId) return;
  const teamCount = Object.entries(roomSession.data.players || {}).filter(([uid, player], index) =>
    uid !== roomSession.uid && getRoomTeam(player, index) === teamId
  ).length;
  if (teamCount >= 4) { showToast('هذا الفريق اكتمل. اختر الفريق الآخر.'); return; }
  try {
    await roomSession.sdk.update(
      roomSession.sdk.ref(roomSession.db, 'rooms/' + roomSession.code + '/players/' + roomSession.uid),
      { team: teamId, ready: false }
    );
    showToast('تم تغيير فريقك. أكّد جاهزيتك من جديد.');
  } catch (error) { showToast(firebaseErrorMessage(error)); }
}
async function toggleRoomReady() {
  if (!roomSession) return;
  const player = roomSession.data?.players?.[roomSession.uid];
  if (!player) return;
  try { await roomSession.sdk.update(roomSession.sdk.ref(roomSession.db, 'rooms/' + roomSession.code + '/players/' + roomSession.uid), { ready: !player.ready }); }
  catch (error) { showToast(firebaseErrorMessage(error)); }
}
async function startRoomGame() {
  if (!roomSession) return;
  const room = roomSession.data;
  const players = Object.values(room?.players || {});
  const teams = calculateRoomTeamStats(room, QUESTIONS);
  const hasBothTeams = teams.every(team => team.players.length > 0);
  if (room.hostUid !== roomSession.uid || players.length < 2 || !hasBothTeams || !players.every(player => player.ready)) {
    showToast('تحتاج المواجهة إلى فريقين، وفارس واحد على الأقل في كل فريق، وأن يكون الجميع جاهزاً.'); return;
  }
  const pool = room.category === 'all' ? QUESTIONS : QUESTIONS.filter(question => question.category === room.category);
  if (pool.length < QUESTION_COUNT) { showToast('عدد الأسئلة في هذا المجال لا يكفي لجولة كاملة.'); return; }
  const questions = shuffle(pool).slice(0, QUESTION_COUNT);
  try {
    await roomSession.sdk.update(roomSession.ref, {
      status: 'playing',
      match: { questionIds: questions.map(question => question.id), currentIndex: 0, startedAt: roomSession.sdk.serverTimestamp() },
    });
  } catch (error) { showToast(firebaseErrorMessage(error)); }
}
function renderRoomQuestion(room, isHost) {
  const area = $('#room-game-area');
  const match = room.match || {};
  const questionIds = match.questionIds || [];
  const index = Number(match.currentIndex || 0);
  const question = QUESTIONS.find(item => item.id === questionIds[index]);
  if (!question) { $('#room-status').textContent = 'تعذّر العثور على السؤال الحالي في بنك الأسئلة.'; return; }
  const players = Object.keys(room.players || {});
  const answerMap = room.answers || {};
  const currentAnswers = players.filter(uid => answerMap[uid]?.[index] !== undefined);
  const myAnswer = answerMap[roomSession.uid]?.[index];
  const allAnswered = players.length > 0 && currentAnswers.length === players.length;
  const category = CATEGORY_MAP[question.category]?.name || '';
  const remaining = Math.max(0, ROOM_QUESTION_TIME - Math.floor((Date.now() - Number(match.startedAt || Date.now())) / 1000));
  const teamResponse = ROOM_TEAM_IDS.map(teamId => {
    const count = Object.entries(room.players || {}).filter(([uid, player], playerIndex) =>
      getRoomTeam(player, playerIndex) === teamId && answerMap[uid]?.[index] !== undefined
    ).length;
    return '<span class="room-response-chip" data-team="' + teamId + '">' + ROOM_TEAM_META[teamId].mascot + ' ' + count + '</span>';
  }).join('');
  area.innerHTML =
    '<div class="room-round-top"><span class="room-round-label">السؤال ' + (index + 1).toLocaleString('ar') + ' من ' + questionIds.length.toLocaleString('ar') + '</span>' +
    '<span class="room-round-category">' + escapeHTML(category) + '</span><span class="room-shared-timer" role="timer" aria-label="الوقت المتبقي ' + remaining + ' ثانية">' + remaining.toLocaleString('ar') + ' ث</span></div>' +
    '<div class="room-battle-line"><span>⚔️ جولة المواجهة</span><span>الإجابات وصلت ' + currentAnswers.length.toLocaleString('ar') + '/' + players.length.toLocaleString('ar') + '</span></div>' +
    '<h3 class="room-game-question">' + escapeHTML(question.q) + '</h3>' +
    '<div class="room-game-options">' + question.a.map((answer, i) =>
      '<button type="button" data-room-choice="' + i + '" ' + (myAnswer !== undefined ? 'disabled aria-pressed="' + (myAnswer.choice === i) + '"' : 'aria-pressed="false"') +
      ' class="' + (myAnswer?.choice === i ? 'selected' : '') + '">' +
      '<span class="room-answer-letter">' + LETTERS[i] + '</span><span>' + escapeHTML(answer) + '</span></button>'
    ).join('') + '</div>' +
    '<div class="room-team-response">' + teamResponse + '</div>' +
    '<div class="room-answer-state">' + (myAnswer !== undefined ? '✓ تم تسجيل إجابتك — تابع نقاط فريقك في لوحة المواجهة.' : 'اختر إجابتك قبل انتهاء الوقت لتكسب فريقك 100 نقطة.') + '</div>' +
    (isHost ? '<button class="btn btn-gold btn-full room-next-round" data-action="room-next" ' + (allAnswered ? '' : 'disabled') + '>' +
      (index === questionIds.length - 1 ? 'اعرض أبطال الميدان 🏆' : 'السؤال التالي ←') + ' (' + currentAnswers.length + '/' + players.length + ')</button>' : '');
  $('#room-status').textContent = myAnswer !== undefined ? 'إجابتك مسجّلة. النقاط تُحدّث مباشرة للفريقين.' : 'أسرع قبل انتهاء الوقت؛ كل إجابة صحيحة تمنح فريقك 100 نقطة.';
  $('.room-panel-actions').hidden = true;
  if (roomSession.timerIndex !== index) {
    clearInterval(roomTicker);
    roomSession.timerIndex = index;
    roomSession.advancePending = false;
    roomTicker = setInterval(() => {
      if (!roomSession || roomSession.data?.status !== 'playing') { clearInterval(roomTicker); roomTicker = null; return; }
      const liveMatch = roomSession.data.match || {};
      const seconds = Math.max(0, ROOM_QUESTION_TIME - Math.floor((Date.now() - Number(liveMatch.startedAt || Date.now())) / 1000));
      const timerLabel = $('.room-shared-timer');
      if (timerLabel) {
        timerLabel.textContent = seconds.toLocaleString('ar') + ' ث';
        timerLabel.setAttribute('aria-label', 'الوقت المتبقي ' + seconds + ' ثانية');
        timerLabel.classList.toggle('is-urgent', seconds <= 5);
      }
      if (seconds <= 0 && roomSession.data.hostUid === roomSession.uid && !roomSession.advancePending && Date.now() - (roomSession.lastAdvanceAttempt || 0) > 5000) advanceRoomQuestion(true);
    }, 250);
  }
}
async function submitRoomAnswer(choice) {
  if (!roomSession || !Number.isInteger(choice) || choice < 0 || choice > 3) return;
  const room = roomSession.data;
  const index = Number(room.match?.currentIndex || 0);
  if (room.status !== 'playing' || room.answers?.[roomSession.uid]?.[index] !== undefined) return;
  const startedAt = Number(room.match?.startedAt || 0);
  if (!startedAt || Date.now() - startedAt >= ROOM_QUESTION_TIME * 1000) {
    showToast('انتهى وقت الإجابة لهذا السؤال.');
    return;
  }
  try {
    await roomSession.sdk.set(roomSession.sdk.ref(roomSession.db, `rooms/${roomSession.code}/answers/${roomSession.uid}/${index}`), { choice, answeredAt: roomSession.sdk.serverTimestamp() });
  } catch (error) { showToast(firebaseErrorMessage(error)); }
}
async function advanceRoomQuestion(force = false) {
  if (!roomSession || roomSession.data?.hostUid !== roomSession.uid) return;
  if (roomSession.advancePending) return;
  roomSession.advancePending = true;
  roomSession.lastAdvanceAttempt = Date.now();
  const room = roomSession.data;
  const index = Number(room.match?.currentIndex || 0);
  const ids = room.match?.questionIds || [];
  const players = Object.keys(room.players || {});
  const answers = room.answers || {};
  const allAnswered = players.length > 0 && players.every(uid => answers[uid]?.[index] !== undefined);
  if (!allAnswered && !force) { roomSession.advancePending = false; showToast('انتظر إجابات جميع الفرسان أو انتهاء الوقت.'); return; }
  try {
    if (index >= ids.length - 1) await roomSession.sdk.update(roomSession.ref, { status: 'finished' });
    else await roomSession.sdk.update(roomSession.ref, { 'match/currentIndex': index + 1, 'match/startedAt': roomSession.sdk.serverTimestamp() });
  } catch (error) { if (roomSession) roomSession.advancePending = false; showToast(firebaseErrorMessage(error)); }
}
function renderRoomResults(room) {
  clearInterval(roomTicker); roomTicker = null;
  const teams = calculateRoomTeamStats(room, QUESTIONS);
  const winner = teams[0].points === teams[1].points ? null : [...teams].sort((a, b) => b.points - a.points)[0];
  const scores = teams.flatMap(team => team.players.map(player => ({ ...player, teamName: team.name })))
    .sort((a, b) => b.points - a.points || b.correct - a.correct);
  renderRoomScoreboard(room, true);
  $('#room-game-area').innerHTML =
    '<div class="room-champion-banner">' +
      '<span class="room-champion-cup">🏆</span><div><small>' + (winner ? 'أبطال هذه المواجهة' : 'مواجهة متعادلة') + '</small>' +
      '<h3>' + (winner ? 'فريق ' + winner.name + ' ينتصر!' : 'تعادل الفريقين!') + '</h3>' +
      '<p>' + (winner ? 'أداء جماعي رائع من فرسان ' + winner.name + '.' : 'تقارب الفريقان في النقاط؛ جولة أخرى تحسم اللقب.') + '</p></div></div>' +
    '<div class="room-final-rank-title">ترتيب الفرسان</div><div class="room-leaderboard">' +
    scores.map((item, index) =>
      '<div class="room-leader-row" data-team="' + item.team + '">' +
      '<span class="room-rank-number">' + (index === 0 ? '♛' : (index + 1).toLocaleString('ar')) + '</span>' +
      '<span class="room-rank-player"><strong>' + escapeHTML(item.name) + '</strong><small>فريق ' + item.teamName + '</small></span>' +
      '<span class="room-rank-correct">' + item.correct.toLocaleString('ar') + ' صحيحة</span><strong>' + item.points.toLocaleString('ar') + ' نقطة</strong></div>'
    ).join('') + '</div>' +
    '<div class="room-status">احتُسبت نقاط الفريقين من الإجابات الصحيحة المسجّلة في الأسئلة العشرة.</div>';
  $('#room-game-area').hidden = false;
  $('#room-player-list').hidden = true;
  $('.room-panel-actions').hidden = true;
  $('#room-status').textContent = 'انتهت المواجهة. النتيجة محفوظة في الغرفة ما دامت مفتوحة.';
}
async function leaveRoom() {
  if (!roomSession) { leaveRoomUI(); return; }
  const current = roomSession;
  try {
    current.unsubscribe?.();
    if (current.isHost) await current.sdk.remove(current.ref);
    else await current.sdk.remove(current.sdk.ref(current.db, `rooms/${current.code}/players/${current.uid}`));
  } catch { /* The room may already have been closed. */ }
  roomSession = null;
  leaveRoomUI('غادرت الغرفة.');
}
function leaveRoomUI(message = '') {
  clearInterval(roomTicker); roomTicker = null;
  roomSession?.unsubscribe?.();
  roomSession = null;
  $('#room-setup-grid').hidden = false;
  $('.room-config-note').hidden = false;
  $('#room-panel').hidden = true;
  $('.room-panel-actions').hidden = false;
  if (message) showToast(message);
  setScreen('rooms');
}
async function copyRoomCode() {
  const code = roomSession?.code;
  if (!code) return;
  try { await navigator.clipboard.writeText(code); showToast('تم نسخ رمز الغرفة.'); }
  catch { showToast(`رمز الغرفة: ${code}`); }
}
async function shareText(title, text, successMessage) {
  try {
    if (typeof window.FursanNativeShare === 'function') {
      await window.FursanNativeShare({ title, text });
    } else if (typeof navigator.share === 'function') {
      await navigator.share({ title, text });
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showToast('تعذّرت المشاركة المباشرة؛ نُسخ النص لتشاركه يدوياً.');
      return;
    } else {
      showToast('المشاركة غير متاحة على هذا الجهاز حالياً.');
      return;
    }
    showToast(successMessage);
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    try {
      await navigator.clipboard.writeText(text);
      showToast('تعذّرت المشاركة المباشرة؛ نُسخ النص لتشاركه يدوياً.');
    } catch { showToast('لم نتمكن من فتح المشاركة أو نسخ النص.'); }
  }
}
async function shareResult() {
  if (!game) { showToast('أكمل جولة أولاً حتى تشارك نتيجتك.'); return; }
  const total = game.questions.length;
  const accuracy = Math.round(game.correct / total * 100);
  const text = [
    '🏆 نتيجتي في فرسان المعرفة',
    'الفارس: ' + state.name,
    'الميدان: ' + categoryName(game.category),
    'النتيجة: ' + game.score.toLocaleString('ar') + ' نقطة',
    'الإجابات الصحيحة: ' + game.correct + ' من ' + total,
    'الدقة: ' + accuracy + '%',
    ...(game.mode === 'campaign' ? ['المرحلة: ' + (game.campaignStage.stageIndex + 1) + ' • ' + CAMPAIGN_WORLDS[game.campaignStage.worldIndex].title] : []),
    'هل تستطيع تحقيق نتيجة أفضل؟'
  ].join('\n');
  await shareText('نتيجتي في فرسان المعرفة', text, 'تم فتح مشاركة نتيجتك.');
}
async function shareRoomInvite() {
  const code = roomSession && roomSession.code;
  if (!code) { showToast('أنشئ غرفة أولاً حتى تشارك الدعوة.'); return; }
  const text = [
    '⚔️ أدعوك إلى ميدان فرسان المعرفة',
    'رمز الغرفة: ' + code,
    'افتح اللعبة، ادخل إلى الميدان، ثم استخدم رمز الدعوة للانضمام.'
  ].join('\n');
  await shareText('دعوة إلى ميدان الفرسان', text, 'تم فتح مشاركة دعوة الغرفة.');
}


// Event delegation keeps the interface lightweight and works in Android WebView.
document.addEventListener('click', event => {
  const categoryButton = event.target.closest('[data-category]');
  if (categoryButton) { startQuiz(categoryButton.dataset.category, 'classic'); return; }
  const choiceButton = event.target.closest('[data-choice]');
  if (choiceButton) { answerQuestion(Number(choiceButton.dataset.choice)); return; }
  const confirmMillionaireButton = event.target.closest('[data-confirm-millionaire]');
  if (confirmMillionaireButton && game?.selectedChoice !== null && game?.selectedChoice !== undefined) { answerQuestion(game.selectedChoice, false, true); return; }
  const lifelineButton = event.target.closest('[data-lifeline]');
  if (lifelineButton) { useMillionaireLifeline(lifelineButton.dataset.lifeline || ''); return; }
  const roomChoice = event.target.closest('[data-room-choice]');
  if (roomChoice) { submitRoomAnswer(Number(roomChoice.dataset.roomChoice)); return; }
  const actionButton = event.target.closest('[data-action]');
  if (!actionButton) return;
  const action = actionButton.dataset.action;
  switch (action) {
    case 'home': setScreen('home'); break;
    case 'play-hub': setScreen('play'); break;
    case 'campaign': setScreen('campaign'); break;
    case 'profile': setScreen('profile'); break;
    case 'review': setScreen('review'); break;
    case 'master-mistake': masterMistake(actionButton.dataset.questionId || ''); break;
    case 'review-tab': reviewMode = actionButton.dataset.tab === 'favorites' ? 'favorites' : 'mistakes'; renderReview(); break;
    case 'toggle-bookmark': toggleQuestionBookmark(actionButton.dataset.questionId || ''); break;
    case 'remove-bookmark': removeQuestionBookmark(actionButton.dataset.questionId || ''); break;
    case 'campaign-stage': startCampaignStage(Number(actionButton.dataset.worldIndex), Number(actionButton.dataset.stageIndex)); break;
    case 'continue-campaign': continueCampaign(); break;
    case 'powerup-fifty': useCampaignPowerup('fifty'); break;
    case 'powerup-time': useCampaignPowerup('time'); break;
    case 'resume-quiz': closeModal(); break;
    case 'rooms': setScreen('rooms'); break;
    case 'start-mixed': startQuiz('all', 'classic'); break;
    case 'millionaire': startQuiz('all', 'millionaire', 15); break;
    case 'quiz-length': setQuizLength(actionButton.dataset.length); break;
    case 'daily': startQuiz('all', 'daily'); break;
    case 'speed': startQuiz('all', 'speed'); break;
    case 'next-question': nextQuestion(); break;
    case 'quit-quiz': quitQuiz(); break;
    case 'retry': retryQuiz(); break;
    case 'skip-match-intro': skipMatchIntro(); break;
    case 'claim-daily-mission': claimDailyMission(actionButton.dataset.missionId || ''); break;
    case 'close-modal': closeModal(); break;
    case 'save-name': saveName(); break;
    case 'toggle-sound': toggleSound(); break;
    case 'toggle-haptics': toggleHaptics(); break;
    case 'edit-name': showModal(); break;
    case 'firebase-settings': showFirebaseSettings(); break;
    case 'save-firebase': saveFirebaseSettings(); break;
    case 'create-room': createRoom(); break;
    case 'join-room': joinRoom(); break;
    case 'room-ready': toggleRoomReady(); break;
    case 'select-room-team': selectRoomTeam(actionButton.dataset.team || ''); break;
    case 'room-start': startRoomGame(); break;
    case 'room-next': advanceRoomQuestion(); break;
    case 'leave-room': leaveRoom(); break;
    case 'copy-room-code': copyRoomCode(); break;
    case 'share-result': shareResult(); break;
    case 'share-room-invite': shareRoomInvite(); break;
    case 'confirm-quit': clearTimeout(matchIntroHandle); $('#match-intro').hidden = true; game = null; closeModal(); setScreen('home'); break;
    case 'clear-history': if (confirm('هل تريد مسح سجل الجولات؟')) clearHistory(); break;
  }
});
$('#next-question').addEventListener('click', nextQuestion);
$('#sound-toggle').addEventListener('click', toggleSound);
$('#modal-backdrop').addEventListener('click', event => { if (event.target.id === 'modal-backdrop') closeModal(); });
$('#join-code').addEventListener('input', event => { event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pauseQuizTimer(); return; }
  resumeQuizTimer();
  if (game && !game.submitted && timerHandle && !game.paused) tickTimer();
});
window.addEventListener('rafiq:native-pause', pauseQuizTimer);
window.addEventListener('rafiq:native-resume', () => {
  if ($('#modal-backdrop').hidden) resumeQuizTimer();
});
window.addEventListener('beforeunload', () => { clearInterval(timerHandle); clearInterval(roomTicker); roomSession?.unsubscribe?.(); });

// Register a small offline cache for the quiz and its question bank.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

renderHome();
$('#sound-icon').textContent = state.sound ? '♪' : '♫̸';
$('#profile-sound-toggle').setAttribute('aria-checked', String(state.sound));
