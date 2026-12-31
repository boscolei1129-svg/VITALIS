export function capacity(days:unknown[],databaseBytes:number,rowBytes?:number,targetMB?:number):{
 records:number;bytes:number;forecast:{days:number;typed:number;raw:number;peakTotal:number;status:string}[]
};
