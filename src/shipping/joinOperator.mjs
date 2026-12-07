export async function joinOperator(db,activityId){
 const {data,error}=await db.rpc('shipping_join_activity',{p_actividad:activityId});
 if(error)throw error;
 return data;
}
export function registerJoinOperator(i18n){
 const words={
  es:{so_add_operator:'Añadir operador',so_join_saved:'Te agregaste a la actividad.',so_join_forbidden:'Necesitas un usuario activo asignado a Shipping.',so_join_missing:'La actividad ya no está disponible.',so_join_closed:'La actividad ya se cerró. Actualiza la lista.',so_join_task_missing:'No se encontró la tarea de esta actividad.'},
  en:{so_add_operator:'Add Operator',so_join_saved:'You joined the activity.',so_join_forbidden:'An active user assigned to Shipping is required.',so_join_missing:'The activity is no longer available.',so_join_closed:'The activity has closed. Refresh the list.',so_join_task_missing:'The task for this activity could not be found.'},
  ko:{so_add_operator:'작업자 추가',so_join_saved:'작업에 참여했습니다.',so_join_forbidden:'Shipping에 배정된 활성 사용자가 필요합니다.',so_join_missing:'작업을 찾을 수 없습니다.',so_join_closed:'작업이 종료되었습니다. 목록을 새로 고치세요.',so_join_task_missing:'해당 작업의 태스크를 찾을 수 없습니다.'}
 };
 for(const [lang,entries] of Object.entries(words))i18n.addResourceBundle(lang,'translation',entries,true,true);
}
