import {useEffect,useRef,useState} from 'react';
import {groups,type Answers} from './daily';
export type Entry={answers:Answers;note:string;plans:string[];mood:string;at:string};
const quick=['Restfulness','Physical energy','Focus','Perceived stress','Daily readiness'];
const activities=['Study','Classes','Work','Sports','Rest'];
export function Morning({initial,sections,save,later,skip,close}:{initial?:Entry;sections:string[];save:(e:Entry)=>void;later:()=>void;skip:()=>void;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 const [full,expand]=useState(false),[answers,set]=useState<Answers>(initial?.answers??{}),[note,write]=useState(initial?.note??''),[plans,plan]=useState(initial?.plans??[]),[mood,feeling]=useState(initial?.mood??'');
 useEffect(()=>{const modal=ref.current!;modal.showModal();return ()=>modal.close()},[]);
 const questions=[...quick,...(plans.includes('Study')||plans.includes('Classes')?['Study readiness']:[]),...(plans.includes('Sports')?['Sports readiness']:[])];
 return <dialog ref={ref} className="morning" aria-labelledby="morning-title" onCancel={e=>{e.preventDefault();close()}}>
 <div className="section-top"><div className="eyebrow">TODAY · OPTIONAL</div><button className="text-btn" onClick={close}>Cancel</button></div>
 <h2 id="morning-title">How are you feeling?</h2>
 <p>Choose only what you want to share. Tap a rating again to clear it. Answers stay in this tab until sign-out or reload.</p>
 <div className="choices">{['Quick','Detailed'].map((s,i)=><button key={s} aria-pressed={full===!!i} onClick={()=>expand(!!i)}>{s}</button>)}</div>
 {sections.includes('Plans')&&<fieldset><legend>What’s ahead?</legend><div className="choices">{activities.map(item=><button key={item} aria-pressed={plans.includes(item)} onClick={()=>plan(old=>old.includes(item)?old.filter(x=>x!==item):[...old,item])}>{item}</button>)}</div></fieldset>}
 {Object.entries(groups).map(([group,keys])=>sections.includes(group)&&<div key={group}>
 {keys.filter(k=>full||questions.includes(k)||answers[k]!=null).map(k=><fieldset key={k}>
 <legend>{k}</legend>
 <div className="ratings">{[1,2,3,4,5].map(n=><button key={n} aria-label={k+' '+n+' of 5'} aria-pressed={answers[k]===n} onClick={()=>set(old=>({...old,[k]:old[k]===n?undefined:n}))}>{n}</button>)}</div>
 <div className="section-top scale"><span>{k==='Mood'?'Very low':k==='Remembered awakenings'?'None':'Very low'}</span><span>{k==='Remembered awakenings'?'Many':'Very high'}</span></div>
 </fieldset>)}</div>)}
 {full&&sections.includes('Wellbeing')&&<label>Emotion in your words<input maxLength={80} autoComplete="off" value={mood} onChange={e=>feeling(e.target.value)}/></label>}
 {full&&<label>Private note<textarea rows={2} maxLength={500} autoComplete="off" value={note} onChange={e=>write(e.target.value)}/></label>}
 <p>Changing modes keeps your answers. Ratings are self-reported.</p>
 <button className="primary" onClick={()=>save({answers,note,mood,plans,at:new Date().toISOString()})}>Save for this session</button>
 {!initial&&<div className="section-top"><button className="text-btn" onClick={later}>In 30 minutes</button><button className="text-btn" onClick={skip}>Skip today</button></div>}
 </dialog>
}
