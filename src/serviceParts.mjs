export const isServicePart = row => row?.service_part === true || row?.productos?.service_part === true;
export const normalFirst = rows => [...rows].sort((a,b)=>Number(isServicePart(a))-Number(isServicePart(b)));
export const serviceDivider = (row,index,rows) => isServicePart(row) && (index===0 || !isServicePart(rows[index-1]));
export function productGroups(options,showService,normalLabel,serviceLabel){
 const normal=options.filter(o=>!isServicePart(o));
 const service=options.filter(isServicePart);
 if(!showService||!service.length)return normal;
 return [{label:normalLabel,options:normal},{label:serviceLabel,options:service}].filter(g=>g.options.length);
}
