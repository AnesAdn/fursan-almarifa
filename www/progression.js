export const CAMPAIGN_STAGES_PER_WORLD = 3;
export const QUESTIONS_PER_STAGE = 6;
export const MIN_STAGE_CORRECT = 4;

export const CAMPAIGN_WORLDS = [
  {id:"quran",category:"quran",title:"وادي النور",subtitle:"رحلة في آيات القرآن ومعانيه",icon:"۞",stages:[
    {title:"بوابة النور",subtitle:"أساسيات تفتح الطريق"},
    {title:"ميدان الآيات",subtitle:"ارفع مستوى التحدي"},
    {title:"اختبار النخبة",subtitle:"امتحان ختامي • 15 ثانية"}
  ]},
  {id:"seerah",category:"seerah",title:"مدينة السيرة",subtitle:"محطات من السيرة النبوية العطرة",icon:"ﷺ",stages:[
    {title:"مولد الهدى",subtitle:"محطات التأسيس"},
    {title:"دروب الدعوة",subtitle:"مواقف وثبات"},
    {title:"فتح المدينة",subtitle:"اختبار ختامي • 15 ثانية"}
  ]},
  {id:"worship",category:"worship",title:"حصن العبادات",subtitle:"معارف في العبادات وأحكامها الأساسية",icon:"☪",stages:[
    {title:"أساس العبادة",subtitle:"أركان ومعارف"},
    {title:"فقه الحياة",subtitle:"أحكام ومواقف"},
    {title:"طريق الإحسان",subtitle:"اختبار ختامي • 15 ثانية"}
  ]},
  {id:"history",category:"history",title:"ممالك التاريخ",subtitle:"صفحات من الحضارة والتاريخ الإسلامي",icon:"✦",stages:[
    {title:"فجر الحضارة",subtitle:"البدايات والتأسيس"},
    {title:"عصور المجد",subtitle:"الدول والإنجازات"},
    {title:"أعلام الأمة",subtitle:"الاختبار الختامي • 15 ثانية"}
  ]}
];

export function campaignStageKey(worldIndex,stageIndex){
  const world=CAMPAIGN_WORLDS[worldIndex];
  if(!world||!Number.isInteger(stageIndex)||stageIndex<0||stageIndex>=CAMPAIGN_STAGES_PER_WORLD)return "";
  return world.id+"-stage-"+(stageIndex+1);
}

export function getStageQuestions(questionBank,category,stageIndex){
  if(!Array.isArray(questionBank)||!Number.isInteger(stageIndex)||stageIndex<0||stageIndex>=CAMPAIGN_STAGES_PER_WORLD)return [];
  const ordered=questionBank
    .filter(question=>question&&question.category===category)
    .slice()
    .sort((a,b)=>(Number(a.level)||1)-(Number(b.level)||1)||String(a.id).localeCompare(String(b.id)));
  const start=stageIndex*QUESTIONS_PER_STAGE;
  return ordered.slice(start,start+QUESTIONS_PER_STAGE);
}

function savedStars(progress,worldIndex,stageIndex){
  const key=campaignStageKey(worldIndex,stageIndex),value=key?progress?.[key]?.stars:0;
  return Number.isInteger(value)&&value>=0?Math.min(3,value):0;
}
export function getStageStars(correct,total=QUESTIONS_PER_STAGE){
  const right=Number(correct),count=Number(total);
  if(!Number.isFinite(right)||!Number.isFinite(count)||count<1)return 0;
  const score=Math.max(0,Math.min(count,Math.floor(right)));
  if(score===count)return 3;
  if(score/count>=5/6)return 2;
  if(score/count>=2/3)return 1;
  return 0;
}
export function isStageUnlocked(progress={},worldIndex,stageIndex){
  if(!CAMPAIGN_WORLDS[worldIndex]||!Number.isInteger(stageIndex)||stageIndex<0||stageIndex>=CAMPAIGN_STAGES_PER_WORLD)return false;
  if(worldIndex===0&&stageIndex===0)return true;
  if(stageIndex>0)return savedStars(progress,worldIndex,stageIndex-1)>=1;
  const previousWorld=worldIndex-1;
  return CAMPAIGN_WORLDS[previousWorld].stages.every((_,index)=>savedStars(progress,previousWorld,index)>=1);
}
export function getCampaignStats(progress={}){
  let completedStages=0,totalStars=0;
  for(let wi=0;wi<CAMPAIGN_WORLDS.length;wi++)for(let si=0;si<CAMPAIGN_STAGES_PER_WORLD;si++){
    const stars=savedStars(progress,wi,si);
    if(stars>0)completedStages++;
    totalStars+=stars;
  }
  const totalStages=CAMPAIGN_WORLDS.length*CAMPAIGN_STAGES_PER_WORLD;
  return{completedStages,totalStages,totalStars,maxStars:totalStages*3};
}
export function getNextAvailableStage(progress={}){
  for(let wi=0;wi<CAMPAIGN_WORLDS.length;wi++)for(let si=0;si<CAMPAIGN_STAGES_PER_WORLD;si++){
    if(isStageUnlocked(progress,wi,si)&&savedStars(progress,wi,si)===0)return{worldIndex:wi,stageIndex:si};
  }
  for(let wi=CAMPAIGN_WORLDS.length-1;wi>=0;wi--)for(let si=CAMPAIGN_STAGES_PER_WORLD-1;si>=0;si--){
    if(isStageUnlocked(progress,wi,si))return{worldIndex:wi,stageIndex:si};
  }
  return{worldIndex:0,stageIndex:0};
}
