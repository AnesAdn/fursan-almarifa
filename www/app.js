import { CATEGORIES, QUESTIONS, CATEGORY_MAP } from './questions.js';
import { CAMPAIGN_WORLDS, QUESTIONS_PER_STAGE, campaignStageKey, getStageStars, isStageUnlocked, getCampaignStats, getNextAvailableStage, getStageQuestions } from './progression.js';

const STORE_KEY = 'fursan-almarifa-progress-v1';
const LEGACY_STORE_KEY = 'fursan-almarifa-progress-v2';
const FIREBASE_KEY = 'fursan-almarifa-firebase-v1';
const QUESTION_COUNT = 10;
const QUESTION_TIME = 20;
const ROOM_QUESTION_TIME = 20;
const SPEED_QUESTION_TIME = 10;
const LETTERS = ['أ', 'ب', 'ج', 'د'];
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const defaultState = () => ({
  name: 'فارس', xp: 0, bestScore: 0, games: 0, correct: 0, streak: 0,
  lastPlayed: '', dailyClaimed: '', sound: true, haptics: true, history: [], achievements: [], mistakes: [], favorites: [], campaign: {}, coins: 0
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
      sound: raw.sound !== false, haptics: raw.haptics !== false, history, achievements, mistakes, favorites, campaign, coins: Math.min(999999, count(raw.coins))
    };
  } catch { return defaultState(); }
}
let state = loadState();
let game = null;
let reviewMode = 'mistakes';
let timerHandle = null;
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
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = kind === 'correct' ? 660 : kind === 'wrong' ? 220 : 420;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.055, context.currentTime + .02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + .17);
    oscillator.connect(gain); gain.connect(context.destination);
    oscillator.start(); oscillator.stop(context.currentTime + .18);
    oscillator.onended = () => context.close();
  } catch { /* Audio is optional. */ }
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
function getQuestions(category = 'all', mode = 'classic') {
  const pool = category === 'all' ? QUESTIONS : QUESTIONS.filter(question => question.category === category);
  const random = mode === 'daily' ? seededRandom(localDateKey()) : Math.random;
  return shuffle(pool, random).slice(0, QUESTION_COUNT).map(question => {
    const options = question.a.map((text, index) => ({ text, correct: index === question.correct }));
    const randomized = shuffle(options, random);
    return { ...question, a: randomized.map(option => option.text), correct: randomized.findIndex(option => option.correct) };
  });
}
function categoryName(id) { return id === 'all' ? 'كل المجالات' : (CATEGORY_MAP[id]?.name || 'ميدان المعرفة'); }
function renderHome() {
  const level = levelFor(state.xp);
  const intoLevel = state.xp % 500;
  const visibleStreak = (state.lastPlayed === localDateKey() || state.lastPlayed === yesterdayKey()) ? state.streak : 0;
  $('#welcome-name').textContent = state.name;
  $('#top-name').textContent = state.name;
  $('#stat-xp').textContent = state.xp.toLocaleString('ar');
  updateCoinWallet();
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
  if (dailyButton) dailyButton.innerHTML = dailyDone ? 'تدرّب مرة أخرى <span>↻</span>' : 'العب الآن <b>←</b>';
  $$('.category-card[data-category]').forEach(card => {
    const count = QUESTIONS.filter(question => question.category === card.dataset.category).length;
    const label = $('.category-count', card);
    if (label) label.textContent = `${count.toLocaleString('ar')} سؤالاً`;
  });
  renderAchievementStrip();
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
  const stage = world.stages[stageIndex];
  const timeLimit = stageIndex === 2 ? 15 : QUESTION_TIME;
  game = {
    category:world.category, mode:"campaign", campaignStage:{worldIndex,stageIndex}, questions,
    index:0,score:0,correct:0,streak:0,answers:[],timeLimit,timeLeft:timeLimit,
    deadline:0,submitted:false,awardedDaily:false,startedAt:Date.now(),
    powerups:{fiftyUsed:false,timeUsed:false},
    lastConfig:{category:world.category,mode:"campaign",worldIndex,stageIndex}
  };
  $("#quiz-mode-label").textContent = "رحلة الفارس • " + world.title;
  $("#quiz-category-title").textContent = stage.title + (stageIndex === 2 ? " • اختبار النخبة" : " • المرحلة " + (stageIndex+1));
  $("#question-mode-tag").textContent = stageIndex === 2 ? "اختبار النخبة" : "طور المغامرة";
  setScreen("quiz");
  renderQuestion();
}

const ACHIEVEMENTS = [
  { id:'first', icon:'✦', title:'خطوة أولى', detail:'أكمل أول جولة', test:() => state.games >= 1 },
  { id:'perfect', icon:'♛', title:'الفارس الكامل', detail:'أحرز 10 من 10', test:() => (state.history || []).some(item => item.correct === item.total && item.total >= 10) },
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
function startQuiz(category = 'all', mode = 'classic') {
  clearInterval(timerHandle);
  const dailyAlready = mode === 'daily' && state.dailyClaimed === localDateKey();
  const questions = getQuestions(category, mode);
  if (questions.length < QUESTION_COUNT) { showToast('عدد الأسئلة في هذا المجال غير كافٍ حالياً.'); return; }
  game = {
    category, mode: dailyAlready ? 'classic' : mode, questions, index: 0, score: 0, correct: 0, streak: 0,
    answers: [], timeLimit: mode === 'speed' ? SPEED_QUESTION_TIME : QUESTION_TIME, timeLeft: mode === 'speed' ? SPEED_QUESTION_TIME : QUESTION_TIME, deadline: 0, submitted: false, awardedDaily: !dailyAlready,
    startedAt: Date.now(), lastConfig: { category, mode: dailyAlready && mode === 'daily' ? 'classic' : mode }
  };
  $('#quiz-mode-label').textContent = mode === 'daily' ? (dailyAlready ? 'مراجعة تحدّي اليوم' : 'تحدّي اليوم') : mode === 'speed' ? 'تحدّي السرعة • 10 ثوانٍ' : 'تحدّي فردي';
  $('#quiz-category-title').textContent = categoryName(category);
  setScreen('quiz');
  renderQuestion();
}
function renderQuestion() {
  if (!game) return;
  const question = game.questions[game.index];
  game.timeLeft = game.timeLimit || QUESTION_TIME;
  game.deadline = Date.now() + game.timeLeft * 1000;
  game.paused = false;
  game.submitted = false;
  const category = CATEGORY_MAP[question.category];
  const level = ['سهل', 'متوسط', 'متقدّم'][Math.min(2, Math.max(0, question.level - 1))];
  $('#question-counter').textContent = `السؤال ${game.index + 1} من ${game.questions.length}`;
  $('#quiz-score').textContent = `${game.score.toLocaleString('ar')} نقطة`;
  $('#quiz-progress-fill').style.width = `${(game.index / game.questions.length) * 100}%`;
  $('.quiz-progress').setAttribute('aria-valuemax', String(game.questions.length));
  $('.quiz-progress').setAttribute('aria-valuenow', String(game.index));
  $('#question-level').textContent = `مستوى ${level}`;
  $('#question-category').textContent = category?.name || '';
  $('#question-text').textContent = question.q;
  $('#question-mode-tag').textContent = game.mode === "campaign" ? (game.campaignStage.stageIndex === 2 ? "اختبار النخبة" : "طور المغامرة") : game.mode === "speed" ? "سباق السرعة" : game.mode === "daily" ? "مهمة اليوم" : "تحدٍ فردي";
  $('.question-stage').classList.toggle('boss-round', game.mode === "campaign" && game.campaignStage?.stageIndex === 2);
  renderBookmarkButton(question.id);
  $('#answers-grid').innerHTML = question.a.map((answer, index) => `<button class="answer-option" data-choice="${index}"><span class="answer-letter">${LETTERS[index]}</span><span class="answer-text">${escapeHTML(answer)}</span></button>`).join('');
  $('#campaign-powerups').hidden = game.mode !== "campaign";
  updateCampaignPowerups();
  $('#answer-feedback').hidden = true;
  $('#answer-feedback').classList.remove('is-wrong');
  $('#next-question').hidden = true;
  $('#timer-chip').classList.remove('urgent');
  $('#timer-value').textContent = String(game.timeLeft);
  updateQuizTimerDial();
  renderQuizStreak();
  $('#streak-hint').textContent = game.streak >= 2 ? `سلسلة رائعة: ${game.streak} إجابات متتالية` : 'ابدأ سلسلة الإجابات الصحيحة';
  clearInterval(timerHandle);
  timerHandle = setInterval(tickTimer, 200);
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
  chip.hidden = !active;
  chip.classList.toggle('is-hot', active && game.streak >= 4);
  if (active) $('#quiz-combo-count').textContent = game.streak.toLocaleString('ar');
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
function answerQuestion(choice, timedOut = false) {
  if (!game || game.submitted) return;
  game.submitted = true;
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
    points = 100 + difficultyBonus + speedBonus + comboBonus;
    game.score += points;
    playTone('correct');
    hapticFeedback('success');
  } else {
    game.streak = 0;
    playTone('wrong');
    hapticFeedback('warning');
  }
  game.answers.push({ questionId: question.id, choice, correct: question.correct, isCorrect, points, timedOut });
  renderQuizStreak();
  $$('.answer-option').forEach((button, index) => {
    button.disabled = true;
    if (index === question.correct) button.classList.add('correct');
    if (index === choice && !isCorrect) button.classList.add('wrong');
  });
  const feedback = $('#answer-feedback');
  feedback.hidden = false;
  feedback.classList.toggle('is-wrong', !isCorrect);
  $('#feedback-icon').textContent = isCorrect ? '✓' : '×';
  $('#feedback-title').textContent = isCorrect ? `إجابة صحيحة! +${points} نقطة` : timedOut ? 'انتهى الوقت!' : 'ليست هذه الإجابة الصحيحة';
  $('#feedback-explanation').textContent = question.why;
  $('#feedback-reference').textContent = `المرجع: ${question.ref}`;
  $('#quiz-score').textContent = `${game.score.toLocaleString('ar')} نقطة`;
  $('#streak-hint').textContent = game.streak >= 2 ? `أحسنت! ${game.streak} إجابات صحيحة متتالية` : 'ثبّت المعلومة وتابع التحدّي';
  $('#next-question').hidden = false;
  $('#next-question').textContent = game.index === game.questions.length - 1 ? 'عرض النتيجة' : 'السؤال التالي';
  $('#timer-chip').classList.remove('urgent');
  updateCampaignPowerups();
}
function nextQuestion() {
  if (!game || !game.submitted) return;
  if (game.index < game.questions.length - 1) {
    game.index += 1;
    renderQuestion();
    return;
  }
  finishQuiz();
}
function finishQuiz() {
  if (!game) return;
  clearInterval(timerHandle);
  const total = game.questions.length;
  const accuracy = Math.round(game.correct / total * 100);
  const dailyBonus = game.mode === 'daily' && game.awardedDaily ? 100 : 0;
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
  const today = localDateKey();
  const oldDate = state.lastPlayed;
  if (oldDate !== today) state.streak = oldDate === yesterdayKey() ? state.streak + 1 : 1;
  state.lastPlayed = today;
  state.games += 1;
  state.correct += game.correct;
  state.xp += xpGain;
  state.bestScore = Math.max(state.bestScore, game.score);
  if (game.mode === 'daily' && game.awardedDaily) state.dailyClaimed = today;
  game.questions.forEach((question, index) => {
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
  $('#result-score').textContent = game.score.toLocaleString('ar');
  $('#result-correct').textContent = `${game.correct}/${total}`;
  $('#result-accuracy').textContent = `${accuracy}%`;
  $('#result-xp').textContent = `+${xpGain}`;
  $('#review-count').textContent = `${total} أسئلة`;
  $('#review-list').innerHTML = game.questions.map((question, index) => {
    const answer = game.answers[index];
    return `<article class="review-item"><span class="review-status ${answer?.isCorrect ? '' : 'bad'}">${answer?.isCorrect ? '✓' : '×'}</span><div><strong>${escapeHTML(question.q)}</strong><small>الإجابة الصحيحة: ${escapeHTML(question.a[question.correct])}</small></div><span class="review-result ${answer?.isCorrect ? '' : 'bad'}">${answer?.isCorrect ? `+${answer.points}` : 'لم تُصب'}</span></article>`;
  }).join('');
  const previousLevel = levelFor(state.xp - xpGain);
  const newLevel = levelFor(state.xp);
  setScreen('result');
  if (newLevel > previousLevel) showToast(`مبروك! وصلت إلى المستوى ${newLevel}`);
  if (game.mode !== "campaign") game.lastConfig = { category: game.category, mode: game.mode };
}
function pauseQuizTimer() {
  if (!game || game.submitted || game.paused) return;
  game.timeLeft = Math.max(0, Math.ceil((game.deadline - Date.now()) / 1000));
  clearInterval(timerHandle);
  timerHandle = null;
  game.paused = true;
}
function resumeQuizTimer() {
  if (!game || game.submitted || !game.paused || !$('#modal-backdrop').hidden) return;
  game.deadline = Date.now() + Math.max(0, game.timeLeft) * 1000;
  game.paused = false;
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
  startQuiz(config.category, config.mode);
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
function displayRoom(room) {
  if (!roomSession || !room) return;
  roomSession.data = room;
  showRoomPanel();
  const isHost = room.hostUid === roomSession.uid;
  const players = Object.entries(room.players || {}).map(([uid, player]) => ({ uid, ...player }));
  $('#room-code-display').textContent = roomSession.code;
  $('#room-panel-title').textContent = room.status === 'lobby' ? 'غرفة الفرسان' : room.status === 'playing' ? 'المنافسة جارية' : 'نتائج الميدان';
  $('#room-state-label').textContent = room.status === 'lobby' ? 'غرفة الانتظار' : room.status === 'playing' ? 'ميدان مباشر' : 'انتهت الجولة';
  $('#room-player-count').textContent = `${players.length} / 8`;
  $('#room-player-list').innerHTML = players.map((player, index) => `<div class="room-player"><span class="room-player-avatar">${escapeHTML([...cleanName(player.name)][0] || 'ف')}</span><strong>${escapeHTML(player.name)}${player.uid === room.hostUid ? ' <small>المضيف</small>' : ''}</strong><small>${player.ready ? 'جاهز' : 'ينتظر'}</small></div>`).join('');
  $('#room-ready-button').hidden = room.status !== 'lobby';
  $('#room-ready-button').textContent = room.players?.[roomSession.uid]?.ready ? 'إلغاء الجاهزية' : 'أنا جاهز';
  $('#room-start-button').hidden = room.status !== 'lobby' || !isHost;
  $('#room-start-button').disabled = players.length < 2 || !players.every(player => player.ready);
  $('.room-panel-actions').hidden = false;
  $('#room-game-area').hidden = room.status === 'lobby';
  if (room.status !== 'playing') { clearInterval(roomTicker); roomTicker = null; }
  if (room.status === 'lobby') {
    $('#room-status').textContent = isHost ? (players.length < 2 ? 'شارك الرمز مع أصدقائك. تبدأ المسابقة عند حضور فارس آخر على الأقل.' : 'كل الفرسان جاهزون. ابدأ المسابقة متى شئت.') : 'أنت في غرفة الانتظار. استعد لانطلاق المنافسة.';
    $('#room-start-button').textContent = 'ابدأ المسابقة';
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
      players: { [uid]: { name, ready: true, joinedAt: connection.sdk.serverTimestamp() } },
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
    await set(ref(connection.db, `rooms/${code}/players/${uid}`), { name, ready: true, joinedAt: connection.sdk.serverTimestamp() });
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
async function toggleRoomReady() {
  if (!roomSession) return;
  const player = roomSession.data?.players?.[roomSession.uid];
  if (!player) return;
  try { await roomSession.sdk.update(roomSession.sdk.ref(roomSession.db, `rooms/${roomSession.code}/players/${roomSession.uid}`), { ready: !player.ready }); }
  catch (error) { showToast(firebaseErrorMessage(error)); }
}
async function startRoomGame() {
  if (!roomSession) return;
  const room = roomSession.data;
  const players = Object.values(room?.players || {});
  if (room.hostUid !== roomSession.uid || players.length < 2 || !players.every(player => player.ready)) {
    showToast('يجب حضور فارسَين على الأقل وأن يكون الجميع جاهزاً.'); return;
  }
  const pool = room.category === 'all' ? QUESTIONS : QUESTIONS.filter(question => question.category === room.category);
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
  area.innerHTML = `
    <div class="room-question-top"><div class="question-kicker"><span class="question-diamond">✦</span><span>السؤال ${index + 1} من ${questionIds.length}</span><span class="question-separator">•</span><span>${escapeHTML(category)}</span></div><span class="room-shared-timer">${remaining}ث</span></div>
    <h3 class="room-game-question">${escapeHTML(question.q)}</h3>
    <div class="room-game-options">${question.a.map((answer, i) => `<button data-room-choice="${i}" ${myAnswer !== undefined ? 'disabled' : ''} class="${myAnswer?.choice === i ? 'selected' : ''}">${LETTERS[i]}. ${escapeHTML(answer)}</button>`).join('')}</div>
    <div class="room-status">إجابات وصلت: ${currentAnswers.length} من ${players.length}${myAnswer !== undefined ? ' • تم تسجيل إجابتك' : ' • اختر إجابتك'}</div>
    ${isHost ? `<button class="btn btn-gold btn-full" data-action="room-next" ${allAnswered ? '' : 'disabled'}>${index === questionIds.length - 1 ? 'إنهاء المسابقة وعرض النتائج' : 'انتقل للسؤال التالي'} (${currentAnswers.length}/${players.length})</button>` : ''}
  `;
  $('#room-status').textContent = myAnswer !== undefined ? 'تم استلام إجابتك. انتظر انتقال المضيف للسؤال التالي.' : 'أجب قبل انتهاء الوقت أو انتقال المضيف للسؤال التالي.';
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
      if (timerLabel) timerLabel.textContent = `${seconds}ث`;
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
  const ids = room.match?.questionIds || [];
  const scores = Object.entries(room.players || {}).map(([uid, player]) => {
    let correct = 0;
    ids.forEach((questionId, index) => {
      const question = QUESTIONS.find(item => item.id === questionId);
      const answer = room.answers?.[uid]?.[index];
      if (question && answer && answer.choice === question.correct) correct++;
    });
    return { uid, name: player.name || 'فارس', correct, score: correct * 100 };
  }).sort((a, b) => b.score - a.score);
  $('#room-game-area').innerHTML = `<span class="pill pill-gold">النتيجة النهائية</span><h3 class="room-game-question">أبطال هذه الجولة</h3><div class="room-leaderboard">${scores.map((item, index) => `<div class="room-leader-row"><span>${index === 0 ? '♛' : index + 1}</span><span>${escapeHTML(item.name)}</span><span>${item.correct}/${ids.length} صحيحة</span><strong>${item.score} نقطة</strong></div>`).join('')}</div><div class="room-status">تُحسب النتائج من الإجابات المسجّلة في الغرفة. نظام الترتيب هنا وديّ بين الأصدقاء.</div>`;
  $('#room-game-area').hidden = false;
  $('.room-panel-actions').hidden = true;
  $('#room-status').textContent = 'انتهت المنافسة. يمكنك نسخ الرمز لمشاركة الغرفة في جولة جديدة بعد إنشاء غرفة أخرى.';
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
    case 'daily': startQuiz('all', 'daily'); break;
    case 'speed': startQuiz('all', 'speed'); break;
    case 'next-question': nextQuestion(); break;
    case 'quit-quiz': quitQuiz(); break;
    case 'retry': retryQuiz(); break;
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
    case 'room-start': startRoomGame(); break;
    case 'room-next': advanceRoomQuestion(); break;
    case 'leave-room': leaveRoom(); break;
    case 'copy-room-code': copyRoomCode(); break;
    case 'share-result': shareResult(); break;
    case 'share-room-invite': shareRoomInvite(); break;
    case 'confirm-quit': game = null; closeModal(); setScreen('home'); break;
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
