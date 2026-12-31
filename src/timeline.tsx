import {useState} from 'react';
type Segment=[number,number,string];
export type TimelineData={start:string;end:string;segments?:Segment[]|null;brief?:Segment[]|null};
const bands=['AWAKE','REM','LIGHT','DEEP','ASLEEP','RESTLESS'];
const colors=['#ffa978','#6fdcca','#85aaff','#ab8afa','#85aaff','#ed9db5'];
const names=['Awake','REM','Light','Deep','Asleep','Restless'];
export function Timeline({night}:{night:TimelineData}){
 const [position,setPosition]=useState(0);
 const {segments,brief}=night;
 if(!segments?.length)return <p>{segments===null?'Stage timing withheld because some intervals could not be verified.':'No stage intervals available for this session.'}</p>;
 const start=Date.parse(night.start),span=Date.parse(night.end)-start;
 const lanes=bands.filter(type=>segments.some(s=>s[2]===type));
 const missing=span-segments.reduce((n,[a,b])=>n+b-a,0);
 const time=(n:number)=>new Date(start+n).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
 const current=segments.find(([a,b])=>a<=position&&position<b);
 const wake=brief?.some(([a,b])=>a<=position&&position<b);
 const detail=time(position)+' · '+(current?names[bands.indexOf(current[2])]+' · '+time(current[0])+' – '+time(current[1]):'No stage recorded')+(wake?' · Brief awakening':'');
 const pct=(x:number)=>100*x/span+'%';
 return <div className="hypno">
 <div className="hypno-grid"><div>{lanes.map(type=><div key={type}>{names[bands.indexOf(type)]}</div>)}</div>
 <div className="hypno-plot">
 <svg aria-hidden="true" width="100%" height={lanes.length*30}>
 {lanes.map((type,i)=><rect key={type} x={0} y={i*30+5} width="100%" height={20} rx={4} fill="var(--elevated)"/>)}
 {segments.map(([a,b,t])=><rect key={a} x={pct(a)} y={lanes.indexOf(t)*30+5} width={pct(b-a)} height={20} rx={3} fill={colors[bands.indexOf(t)]}/>)}
 {brief?.map(([a,b])=><rect key={'b'+a} x={pct(a)} y={0} width={pct(b-a)} height="100%" fill="#ffb67c" opacity=".55"/>)}
 <line x1={pct(position)} x2={pct(position)} y1={0} y2="100%" stroke="var(--text)" strokeWidth={2}/>
 </svg>
 <input type="range" min="0" max={span-1} step="1" aria-label="Inspect sleep stages" aria-valuetext={detail} value={position} onChange={e=>setPosition(+e.target.value)}
 onKeyDown={e=>{if(['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key)){
 e.preventDefault();const forward=['ArrowRight','ArrowUp'].includes(e.key);
 const stops=[...new Set([0,...segments.flatMap(([a,b])=>[a,b]),...(brief??[]).flatMap(([a,b])=>[a,b])])].sort((a,b)=>a-b);
 setPosition(forward?Math.min(span-1,stops.find(n=>n>position)??span-1):stops.reverse().find(n=>n<position)??0);
 }}}/>
 </div></div>
 <p className="hypno-detail">{detail}</p>
 <p>Drag to inspect or use the arrow keys.{missing>0?' Gaps have no stage data.':''}{brief?.length?' Amber bands mark brief awakenings.':''}{brief===null?' Brief awakening times could not be verified.':''}</p>
 </div>
}
