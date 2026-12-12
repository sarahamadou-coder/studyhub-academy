// Content-based identifiers avoid attributing old progress to changed questions.
export function key(...parts){return parts.map(p=>String(p)).join('\u001f');}
export const pointKey=(c,p)=>key(c.id,p.point);
export const questionKey=(c,q)=>key(c.id,q.question,JSON.stringify(q.choices??[]),q.answer_index??q.answer);
export const cardKey=(c,f)=>key(c.id,f.q,f.a);
export const planKey=(d,t)=>key(d.day,t);
let NAME='studyhub.progress.v1', DATA='studyhub.dataset.v1';
export function setAccount(id){const suffix=id?'.'+id:'';NAME='studyhub.progress.v1'+suffix;DATA='studyhub.dataset.v1'+suffix;}
export function fresh(){return {version:1,learned:{},cards:{},questions:{},sessions:[],plan:{},theme:'light',font:'normal'};}
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v);
const safeMap=(v,check)=>Object.fromEntries(Object.entries(obj(v)?v:{}).filter(([k,x])=>!['__proto__','constructor','prototype'].includes(k)&&check(x)));
export function validateProgress(v){if(!obj(v)||v.version!==1||!obj(v.learned)||!obj(v.cards)||!obj(v.questions)||!obj(v.plan)||!Array.isArray(v.sessions))throw Error('Fichier de progression invalide (version 1 attendue).');return {version:1,learned:safeMap(v.learned,x=>typeof x==='boolean'),plan:safeMap(v.plan,x=>typeof x==='boolean'),cards:safeMap(v.cards,x=>obj(x)&&Number.isInteger(x.box)&&x.box>=1&&x.box<=3&&Number.isFinite(x.due)&&x.due>=0),questions:safeMap(v.questions,x=>obj(x)&&Number.isInteger(x.attempts)&&x.attempts>=1&&Number.isInteger(x.correct)&&x.correct>=0&&x.correct<=x.attempts&&typeof x.lastCorrect==='boolean'),sessions:v.sessions.filter(x=>obj(x)&&typeof x.date==='string'&&Number.isFinite(Date.parse(x.date))&&Number.isInteger(x.total)&&x.total>0&&Number.isInteger(x.score)&&x.score>=0&&x.score<=x.total&&typeof x.label==='string').slice(-500),theme:v.theme==='dark'?'dark':'light',font:['normal','large','xl'].includes(v.font)?v.font:'normal'};}
export function load(){try{const raw=localStorage.getItem(NAME);return raw?validateProgress(JSON.parse(raw)):fresh();}catch{return fresh();}}
export function save(p){try{localStorage.setItem(NAME,JSON.stringify(p));return true;}catch{return false;}}
export function readDataset(){try{return localStorage.getItem(DATA);}catch{return null;}}
export function storeDataset(d){try{localStorage.setItem(DATA,JSON.stringify(d));return true;}catch{return false;}}
export function clearDataset(){try{localStorage.removeItem(DATA);return true;}catch{return false;}}
export function download(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export function progress(c,p){const points=c.must_learn.map(x=>!!p.learned[pointKey(c,x)]),qs=c.quiz.map(q=>!!p.questions[questionKey(c,q)]?.lastCorrect),fs=c.flashcards.map(f=>(p.cards[cardKey(c,f)]?.box??1)===3);const all=[...points,...qs,...fs];return all.length?Math.round(100*all.filter(Boolean).length/all.length):0;}
export function recordQuestion(p,k,correct){const old=p.questions[k]??{attempts:0,correct:0};p.questions[k]={attempts:old.attempts+1,correct:old.correct+Number(correct),lastCorrect:correct};}
export function reviewCard(p,k,known,now=Date.now()){const box=known?Math.min(3,(p.cards[k]?.box??1)+1):1;const days=[0,1,3,7][box];return p.cards[k]={box,due:now+days*86400000};}
