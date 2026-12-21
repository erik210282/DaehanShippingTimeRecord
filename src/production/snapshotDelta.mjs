// Component-owned delta cache: no disk persistence or sharing between sessions.
// Each call is authorized by the existing RPC. Only unchanged response fields are reused.
export async function readSnapshotDelta(db, cache, rpc, params = {}, loadFallback) {
 const key = JSON.stringify([rpc, params]);
 const prev = cache.current?.key === key ? cache.current : null;
 const current = {key, versions:prev?.versions || {}, snapshot:prev?.snapshot || {}};
 cache.current = current;
 const {data,error} = await db.rpc(rpc + '_delta', {...params,p_versions:current.versions});
 // Rollout compatibility: only fall back when the new RPC is genuinely missing.
 if(error){
  if(!['PGRST202','42883'].includes(error.code)) throw error;
  if(loadFallback) return loadFallback();
  const fallback = await db.rpc(rpc,params);
  if(fallback.error) throw fallback.error;
  return fallback.data;
 }
 if(!data || !data.versions || !data.changed || Array.isArray(data.versions) || Array.isArray(data.changed)) throw Error('invalid_snapshot');
 const snapshot = Object.fromEntries(Object.entries(data.versions).map(([field,revision])=>{
  if(Object.prototype.hasOwnProperty.call(data.changed,field)) return [field,data.changed[field]];
  if(current.versions[field] === revision && Object.prototype.hasOwnProperty.call(current.snapshot,field)) return [field,current.snapshot[field]];
  throw Error('invalid_snapshot_delta');
 }));
 if(cache.current === current){current.versions=data.versions;current.snapshot=snapshot;}
 return snapshot;
}

export async function readDailyReports(db,cache,loadRows){
 const grouped=await readSnapshotDelta(db,cache,'production_daily_reports',{},async()=>{
  const groups={};
  for(const row of await loadRows()) (groups[row.production_date] ||= []).push(row);
  return groups;
 });
 return Object.keys(grouped).sort().reverse().flatMap(day=>grouped[day]);
}
