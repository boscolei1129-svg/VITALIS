export type Interval={start:string;end:string;asleep:number;nap:boolean;main:boolean};
export function mainNight<T extends Interval>(sessions:T[]){
 const nights=sessions.filter(s=>!s.nap);
 const preferred=nights.filter(s=>s.main);
 return preferred.length===1?preferred[0]:nights.length===1?nights[0]:undefined;
}
export function timing(session:Interval){
 const start=Date.parse(session.start),end=Date.parse(session.end);
 const elapsed=(end-start)/60000;
 if(!Number.isFinite(elapsed)||elapsed<=0||elapsed>1440||!Number.isInteger(session.asleep)||session.asleep<0)return null;
 return {midpoint:new Date(start+(end-start)/2).toISOString(),elapsed,
  efficiency:session.asleep<=elapsed?Math.round(session.asleep*1000/elapsed)/10:null};
}
export function shift(values:(number|undefined)[]){
 const pairs:number[]=[];
 for(let i=1;i<values.length;i++){
  const a=values[i-1],b=values[i];
  if(a===undefined||b===undefined||![a,b].every(n=>Number.isFinite(n)&&n>=0&&n<1440))continue;
  const distance=Math.abs(a-b);
  pairs.push(Math.min(distance,1440-distance));
 }
 return {pairs:pairs.length,mean:pairs.length>=2?Math.round(pairs.reduce((a,b)=>a+b,0)/pairs.length):null};
}
export const dayKey=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
export function datesEndingAt(d:Date){
 return Array.from({length:7},(_,i)=>dayKey(new Date(d.getFullYear(),d.getMonth(),d.getDate()+i-6,12)));
}
export const groups={
 'Sleep':['Sleep satisfaction','Restfulness','Remembered awakenings'],
 'Body':['Physical energy','Physical fatigue','Recovery','Soreness','Discomfort','Feeling unwell'],
 'Mind':['Alertness','Focus','Motivation','Mental fatigue'],
 'Wellbeing':['Perceived stress','Tension','Mood'],
 'Plans':['Daily readiness','Study readiness','Sports readiness']
};
export type Answers=Partial<Record<string,number>>;
export function rating(answers:Answers,key:string){
 const n=answers[key];
 return typeof n==='number'&&Number.isInteger(n)&&n>=1&&n<=5?n:null;
}
export function due(now:Date,start:string,postpone:number,done:boolean){
 const minutes=now.getHours()*60+now.getMinutes();
 const [h,m]=start.split(':').map(Number);
 return !done&&now.getTime()>=postpone&&minutes>=60*h+m&&minutes<720;
}
export function changeText(now:number|undefined,prior:number|null,unit:string){
 if(now===undefined||!Number.isFinite(now)||prior===null)return null;
 const delta=Math.round((now-prior)*100)/100;
 return delta===0?'at the earlier median':Math.abs(delta)+' '+unit+(delta>0?' above':' below')+' the earlier median';
}
