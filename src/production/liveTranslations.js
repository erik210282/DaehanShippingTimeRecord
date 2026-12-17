import {registerDowntime} from './downtimeCodes.mjs';
const phrases={"final_report":["Reporte final","Final report","최종 보고"],"target_pending":["Pendiente de meta","Target pending","목표 대기 중"],"title":["Seguimiento de producción","Production monitoring","생산 모니터링"],"dashboard":["Dashboard","Dashboard","대시보드"],"partial":["Reporte Parcial","Progress Report","중간 보고"],"targets":["Metas por Producto","Product Targets","제품별 목표"],"hint":["Captura el total acumulado desde el inicio, no solo las piezas del último intervalo. La hora del reporte se guarda automáticamente. Estos reportes no modifican inventario; conserva el reporte final del día.","Enter the cumulative total since start, not just output during the last interval. Report time is saved automatically. These reports do not change inventory; keep the end-of-day report.","시작 이후 누적 수량을 입력하세요. 보고 시간은 자동 저장됩니다. 재고는 변경되지 않으며 일일 최종 보고는 별도로 유지합니다."],"target_hint":["La meta es por hora transcurrida, incluyendo breaks y downtime. Los cambios de meta se aplican a nuevas sesiones; las activas conservan su meta inicial.","Targets use elapsed hours, including breaks and downtime. Target changes apply to new sessions; active sessions retain their original target.","휴식 및 정지를 포함한 경과 시간 기준입니다. 목표 변경은 새 세션에만 적용됩니다."],"new_run":["Nueva sesión de máquina","New machine session","새 기계 세션"],"capture":["Registrar avance","Record progress","진행 기록"],"close_run":["Finalizar sesión","End session","세션 종료"],"close_confirm":["¿Finalizar el seguimiento de esta máquina? Primero registra su cantidad final acumulada. El reporte del final del día se captura por separado.","End this machine session? Record its final cumulative quantity first. The end-of-day report is captured separately.","세션을 종료할까요? 최종 누적 수량을 먼저 기록하세요. 일일 보고는 별도입니다."],"quantity":["Piezas producidas acumuladas","Cumulative produced pieces","누적 생산 수량"],"start_date":["Fecha de inicio","Start date","시작 날짜"],"start_time":["Hora de inicio","Start time","시작 시간"],"rate":["Meta: piezas por hora","Target: pieces per hour","목표: 시간당 수량"],"interval":["Reportar cada (horas)","Report every (hours)","보고 주기 (시간)"],"warning":["Alerta amarilla por debajo de (%)","Yellow alert below (%)","노란 경고 기준 (%)"],"critical":["Alerta roja por debajo de (%)","Red alert below (%)","빨간 경고 기준 (%)"],"active":["Líneas activas","Active lines","활성 라인"],"alerts":["Producción baja","Low production","낮은 생산"],"overdue":["Reporte atrasado","Report overdue","보고 지연"],"on_track":["En meta","On target","목표 달성"],"no_active":["Sin líneas activas.","No active lines.","활성 라인이 없습니다."],"no_targets":["Configura las metas antes de registrar avances.","Configure targets before recording progress.","진행 기록 전에 목표를 설정하세요."],"expected":["Piezas esperadas al corte","Expected pieces at report time","보고 시점 예상 수량"],"attainment":["Cumplimiento","Attainment","달성률"],"gap":["Piezas faltantes para la meta","Pieces behind target","목표 부족 수량"],"actual_rate":["Ritmo real (pzs/h)","Actual rate (pcs/h)","실제 생산 속도 (개/시간)"],"last":["Último reporte","Last report","최근 보고"],"due":["Siguiente reporte","Next report","다음 보고"],"history":["Reportes parciales recientes","Recent progress reports","최근 중간 보고"],"closed":["Finalizada","Ended","종료"],"saved":["Avance guardado","Progress saved","진행 저장 완료"],"error_title":["Revisa la captura","Check the entry","입력 확인"],"ack":["Entendido","OK","확인"],"target_invalid":["Captura una meta mayor a cero, intervalo de 2 o 3 horas y porcentajes: 0 < rojo < amarillo ≤ 100.","Enter a positive target, a 2 or 3 hour interval, and percentages: 0 < red < yellow ≤ 100.","양수 목표, 2 또는 3시간 주기와 0 < 빨강 < 노랑 ≤ 100을 입력하세요."],"quantity_invalid":["La cantidad acumulada debe ser un entero no negativo y no puede bajar respecto al reporte anterior.","Cumulative quantity must be a non-negative integer and cannot decrease from the previous report.","누적 수량은 0 이상의 정수이며 이전 보고보다 작을 수 없습니다."],"start_invalid":["Captura un inicio anterior a la hora actual y dentro de las últimas 24 horas.","Enter a start before the current time and within the last 24 hours.","현재보다 이전이며 최근 24시간 이내의 시작을 입력하세요."],"target_missing":["Este producto no tiene meta. Pide al supervisor que la configure.","This product has no target. Ask your supervisor to configure it.","제품 목표가 없습니다. 감독자에게 설정을 요청하세요."],"station_busy":["Esta estación ya tiene una sesión activa. Continúa esa sesión o finalízala antes de abrir otra.","This station already has an active session. Continue it or end it before opening another.","활성 세션이 있습니다. 계속하거나 종료 후 새로 시작하세요."],"run_closed":["La sesión ya fue finalizada. Actualiza la lista y crea una nueva.","This session has ended. Refresh the list and create a new one.","세션이 종료되었습니다. 목록을 갱신하고 새로 생성하세요."],"expired":["La sesión superó 24 horas. Finalízala y abre una nueva.","This session exceeded 24 hours. End it and start a new one.","24시간을 초과했습니다. 종료 후 새로 시작하세요."],"performance_hint":["Los KPIs corresponden al último reporte recibido. Un reporte atrasado se indica por separado.","KPIs reflect the last received report. Overdue reporting is shown separately.","KPI는 최근 보고 기준입니다. 보고 지연은 별도 표시됩니다."],"only_target":["Solo aparecen productos con meta configurada.","Only products with configured targets are shown.","목표가 설정된 제품만 표시됩니다."],"all":["Todas","All","전체"]};
Object.assign(phrases,{force_reason_required:["Escribe un motivo de entre 5 y 2000 caracteres.","Enter a reason between 5 and 2000 characters.","사유를 5~2000자로 입력하세요."],"target8":["Meta 8 horas (pzs)","8-hour target (pcs)","8시간 목표 (개)"],"target10":["Meta 10 horas (pzs)","10-hour target (pcs)","10시간 목표 (개)"],"shift":["Turno de referencia","Reference shift","기준 교대"],"shift_target":["Meta del turno","Shift target","교대 목표"],"hours8":["8 horas","8 hours","8시간"],"hours10":["10 horas","10 hours","10시간"],"hint":["Registra las piezas acumuladas cuando se haga el reporte. La hora se guarda automáticamente; el avance esperado usa la meta del turno de 8 o 10 horas. El inventario se confirma en el reporte final del día.","Record cumulative pieces whenever a report is made. Report time is saved automatically; expected progress uses the 8- or 10-hour shift target. Inventory is confirmed in the end-of-day report.","필요할 때 누적 수량을 보고하세요. 시간은 자동 저장되며 예상 생산량은 8시간 또는 10시간 목표를 기준으로 합니다. 재고는 일일 최종 보고에서 반영됩니다."],"target_hint":["Define ambas metas por producto. Los reportes se capturan libremente; no hay un intervalo obligatorio. Las sesiones activas conservan su meta inicial.","Set both targets for each product. Report whenever needed; there is no mandatory interval. Active sessions keep their original target.","제품별 두 목표를 설정하세요. 보고 주기는 자유이며 활성 세션은 초기 목표를 유지합니다."],"target_invalid":["Captura metas enteras mayores a cero para 8 y 10 horas. Los porcentajes deben cumplir: 0 < rojo < amarillo ≤ 100.","Enter positive integer targets for both 8 and 10 hours. Percentages must satisfy: 0 < red < yellow ≤ 100.","8시간 및 10시간 목표에 양의 정수를 입력하세요. 0 < 빨강 < 노랑 ≤ 100이어야 합니다."],"status_warning":["Por debajo de la meta","Below target","목표 미달"],"status_critical":["Producción crítica","Critical production","생산 심각"],"status_on_track":["Dentro de la meta","On target","목표 달성"],"status_pending":["Sin reporte","No report","보고 없음"],"edit_run":["Editar sesión","Edit session","세션 수정"],"edit_checkpoint":["Editar reporte parcial","Edit progress report","중간 보고 수정"],"delete_title":["Confirmar eliminación","Confirm deletion","삭제 확인"],"delete_confirm":["¿Eliminar este registro? Podrás deshacer esta acción.","Delete this record? You can undo this action.","이 기록을 삭제할까요? 취소할 수 있습니다."],"undo":["Deshacer","Undo","실행 취소"],"deleted":["Registro eliminado.","Record deleted.","기록이 삭제되었습니다."],"saved_changes":["Cambios guardados.","Changes saved.","변경 내용이 저장되었습니다."],"report_deleted":["El registro fue eliminado. Actualiza la lista.","This record was deleted. Refresh the list.","기록이 삭제되었습니다. 목록을 갱신하세요."],"day":["Día del reporte","Report date","보고 날짜"],"today":["Hoy","Today","오늘"],"session":["Sesión de máquina","Machine session","기계 세션"],"section_details":["Datos de la sesión","Session details","세션 정보"],"section_output":["Avance de producción","Production progress","생산 진행"],"section_goals":["Metas del turno","Shift targets","교대 목표"],"section_alerts":["Alertas de cumplimiento","Attainment alerts","달성 경고"],"history":["Reportes parciales del día","Daily progress reports","일일 중간 보고"],"no_history":["No hay reportes para el día seleccionado.","No reports for the selected date.","선택한 날짜에 보고가 없습니다."],"quantity_invalid":["La cantidad debe ser un entero no negativo y mantener el orden acumulado respecto a los reportes anterior y siguiente.","Quantity must be a non-negative integer and maintain cumulative order relative to the previous and next reports.","수량은 0 이상의 정수이며 이전 및 다음 보고와 누적 순서를 유지해야 합니다."],"performance_hint":["El color muestra el cumplimiento al último corte disponible del día seleccionado. Verde: dentro de meta; amarillo: bajo la meta; rojo: producción crítica.","Color reflects attainment at the latest available report for the selected date. Green: on target; yellow: below target; red: critical production.","선택한 날짜의 최근 보고 기준입니다. 초록: 목표 달성, 노랑: 미달, 빨강: 심각."],"view_date":["Consulta por día","View by date","날짜별 조회"],"edit_time_hint":["Al editar una cantidad se conserva la hora original del reporte.","Editing quantity preserves the original report timestamp.","수량을 수정해도 원래 보고 시간은 유지됩니다."],"lines":["Sesiones del día","Sessions for this date","해당 날짜 세션"]});
Object.assign(phrases,{shared_run:['Esta estación tiene una sesión iniciada por otro usuario. El responsable o un supervisor puede actualizarla.','This station has a session started by another user. Its owner or a supervisor can update it.','이 스테이션에는 다른 사용자가 시작한 세션이 있습니다. 담당자 또는 감독자가 수정할 수 있습니다.']});
Object.assign(phrases,{"running_hours":["Tiempo de línea (h)","Line running time (h)","라인 경과 시간 (시간)"],"working_hours":["Horas efectivas","Total working hours","실제 작업 시간"],"unplanned_minutes":["Downtime (min)","Downtime (min)","비계획 정지 (분)"],"result":["Resultado","Result","결과"],"efficiency":["Eficiencia","Efficiency","효율"],"average_uph":["UPH promedio","Average UPH","평균 UPH"],"uph_target":["UPH Target","UPH Target","목표 UPH"],"target_mismatch":["Las metas deben usar el mismo UPH: 8 h / 7.5 y 10 h / 9.3.","Targets must use the same UPH: 8 h / 7.5 and 10 h / 9.3.","8시간 목표 / 7.5 및 10시간 목표 / 9.3의 UPH가 같아야 합니다."],"finish_date":["Fecha de término","Finish date","종료 날짜"],"finish_time":["Hora de término","Finish time","종료 시간"],"finish_invalid":["Captura una fecha y hora de término posterior al inicio, sin horas futuras. La hora de captura del avance no limita el cierre.","Enter a finish date and time after start, without future times. Progress report capture times do not limit closure.","시작 이후의 종료 시간을 입력하세요. 미래 시간은 사용할 수 없습니다. 중간 보고 입력 시간은 종료 시간을 제한하지 않습니다."],"finish_hint":["Captura las cantidades finales y la hora real de término. Los paros son acumulados desde el inicio y se conservan para el próximo reporte.","Enter final quantities and the actual finish time. Downtime is cumulative from start and is retained for the next report.","최종 수량과 실제 종료 시간을 입력하세요. 정지는 시작부터 누적되며 다음 보고에 유지됩니다."],"progress_downtime_hint":["Conserva los paros anteriores y agrega los nuevos. No vuelvas a registrar un paro que ya aparece.","Keep previous downtime and add new events. Do not enter an event that is already listed.","기존 정지를 유지하고 새 정지를 추가하세요. 표시된 정지를 다시 입력하지 마세요."],"dashboard_summary":["Avance por estación y producto","Progress by station and product","공정 및 제품별 진행"],"actual_rate":["Actual rate (UPH)","Actual rate (UPH)","실제 속도 (UPH)"]});
Object.assign(phrases,{target_invalid:['Captura metas positivas; las dos metas deben compartir el mismo UPH efectivo. Los porcentajes deben cumplir: 0 < rojo < amarillo ≤ 100.','Enter positive targets using the same effective UPH. Percentages must satisfy: 0 < red < yellow ≤ 100.','같은 유효 UPH로 양수 목표를 입력하세요. 0 < 빨간색 < 노란색 ≤ 100이어야 합니다.']});
Object.assign(phrases,{hint:['Registra las piezas acumuladas. La meta se ajusta a las horas efectivas reales. El inventario se confirma en el Reporte Diario.','Record cumulative pieces. The target follows actual working time. Inventory is confirmed in the Daily Report.','누적 생산 수량을 입력하세요. 목표는 실제 작업 시간에 따라 계산됩니다. 재고는 일일 보고서에서 확정됩니다.'],shift_target:['Meta Ajustada','Adjusted Target','조정 목표'],actual_rate:['UPH Real','Actual UPH','실제 UPH']});
Object.assign(phrases,{unplanned_minutes:['Paros no Programados (min)','Unplanned Downtime (min)','비계획 정지 (분)'],uph_target:['UPH Objetivo','Target UPH','목표 UPH']});
Object.assign(phrases,{production_status:['Estado de producción','Production status','생산 상태'],session_status:['Estado de sesión','Session status','세션 상태'],report_start:['Inicio','Start','시작'],first_report:['1er reporte','1st report','1차 보고'],numbered_report:['Reporte {{number}}','Report {{number}}','{{number}}차 보고']});
Object.assign(phrases,{
 finish_product:['Terminar producto','Finish product','제품 종료'],finish_named:['Terminar {{part}}','Finish {{part}}','{{part}} 종료'],select_finish:['Selecciona al menos un producto para terminar.','Select at least one product to finish.','종료할 제품을 하나 이상 선택하세요.'],downtime_product:['Productos afectados por el paro','Products affected by downtime','정지 영향을 받는 제품'],break_settings:['Configuración de Break / Lunch','Break / Lunch Settings','휴식 / 점심 설정'],break_hint:['Define la duración de cada descanso. Al capturar Break o Lunch solo ingresa la hora inicial; la hora final se calcula automáticamente. Las capturas existentes conservan su duración.','Set each break duration. Enter only the start time for Break or Lunch; the end is calculated automatically. Existing readings keep their duration.','휴식 시간을 설정하세요. 휴식 또는 점심 시작 시간만 입력하면 종료 시간이 자동 계산됩니다. 기존 기록의 시간은 유지됩니다.'],break_minutes:['Break (minutos)','Break (minutes)','휴식 (분)'],lunch_minutes:['Lunch (minutos)','Lunch (minutes)','점심 (분)'],break_saved:['Duraciones guardadas.','Durations saved.','시간이 저장되었습니다.'],break_invalid:['Captura duraciones enteras entre 1 y 240 minutos.','Enter whole durations between 1 and 240 minutes.','1~240분의 정수를 입력하세요.']
});
Object.assign(phrases,{
 reopen_product:['Reabrir producto','Reopen Product','제품 다시 열기'],
 reopen_confirm:['Se conservarán las piezas acumuladas. El tiempo y la meta volverán a sumar desde ahora; el intervalo cerrado no contará.','Accumulated pieces will be preserved. Time and target will resume now; the closed interval will not count.','누적 수량을 유지합니다. 시간과 목표는 지금부터 다시 누적되며 닫혀 있던 시간은 제외됩니다.'],
 reopen_changed:['El estado del producto cambió. Actualiza la página e intenta de nuevo.','The product status changed. Refresh and try again.','제품 상태가 변경되었습니다. 새로고침 후 다시 시도하세요.'],
 reopen_expired:['Este turno ya superó las 24 horas. Inicia una nueva sesión.','This shift has reached 24 hours. Start a new session.','이 근무조가 24시간에 도달했습니다. 새 세션을 시작하세요.'],
 reopen_posted:['El reporte ya fue confirmado en inventario. Inicia una nueva sesión para continuar.','The report was already posted to inventory. Start a new session to continue.','이미 재고에 반영된 보고서입니다. 계속하려면 새 세션을 시작하세요.'],
 inactive:['Producto cerrado','Product closed','제품 닫힘'],inactive_hint:['Este intervalo no cuenta como producción ni como paro de máquina.','This interval is excluded from production time and machine downtime.','이 구간은 생산 시간과 기계 중단 시간에서 제외됩니다.']
});
Object.assign(phrases,{
 "reopen_date": [
  "Fecha De Reapertura",
  "Reopen Date",
  "재개 날짜"
 ],
 "reopen_time": [
  "Hora De Reapertura",
  "Reopen Time",
  "재개 시간"
 ],
 "reopen_hint": [
  "Indica cuándo se volvió a abrir o cuándo se abrirá. Todos los productos disponibles están seleccionados; desmarca los que no correspondan. Una reapertura futura permanece cerrada hasta esa hora.",
  "Choose when production resumed or will resume. All available products are selected; deselect any that do not apply. A future reopening stays closed until that time.",
  "재개한 시간 또는 재개할 시간을 선택하세요. 해당하지 않는 제품은 선택 해제하세요. 예약 시간까지 생산은 종료 상태로 유지됩니다."
 ],
 "force_finish": [
  "Forzar Finalización",
  "Force Finish",
  "강제 종료"
 ],
 "force_reason": [
  "Motivo",
  "Reason",
  "사유"
 ],
 "force_hint": [
  "Se usará el último avance registrado, o 0 si no hay avance. Completa o corrige las cantidades en el borrador del Reporte Diario.",
  "The last recorded count will be used, or 0 if no progress was recorded. Complete or correct the quantities in the Daily Report draft.",
  "마지막 기록 수량을 사용하며 기록이 없으면 0을 사용합니다. 일일 보고서 초안에서 수량을 입력하거나 수정하세요."
 ],
 "force_reason_invalid": ["El motivo admite hasta 2000 caracteres.","The reason can be up to 2000 characters.","사유는 최대 2000자까지 입력할 수 있습니다."],
 "force_select_all": ["Seleccionar todas las estaciones", "Select all workstations", "모든 작업장 선택"],
 "force_clear_all": ["Quitar todas las selecciones", "Clear all selections", "모든 선택 해제"],
 "force_finish_selected": ["Cerrar selección ({{count}})", "Close selection ({{count}})", "선택 종료 ({{count}})"],
 "force_empty": ["No hay sesiones abiertas para cerrar.","There are no open sessions to close.","종료할 열린 세션이 없습니다."],
 "force_saved": ["Sesión cerrada. Completa el borrador en Reporte Diario.","Session closed. Complete the draft in Daily Report.","세션이 종료되었습니다. 일일 보고서의 초안을 완료하세요."],
 "reopen_time_invalid": [
  "Indica una fecha y hora de reapertura válidas, posteriores al cierre y antes de las 24 horas del turno.",
  "Choose a valid reopening date and time after closure and within 24 hours of shift start.",
  "종료 이후, 근무 시작 후 24시간 이내의 재개 시간을 선택하세요."
 ],
 "reopen_scheduled": [
  "Reapertura Programada",
  "Scheduled Reopening",
  "재개 예약"
 ],
 "cancel_reopen": [
  "Cancelar Reapertura",
  "Cancel Reopening",
  "재개 취소"
 ],
 "reopen_failed": [
  "La reapertura no pudo iniciarse.",
  "The scheduled reopening could not start.",
  "예약 재개를 시작할 수 없습니다."
 ],
 "reopen_already_scheduled": [
  "Ya existe una reapertura programada para este producto.",
  "This product already has a scheduled reopening.",
  "이미 예약된 재개가 있습니다."
 ],
 "force_reopen_only": [
  "Solo se puede forzar la finalización de productos reabiertos.",
  "Only reopened products can be force finished.",
  "재개된 제품만 강제 종료할 수 있습니다."
 ]
});
Object.assign(phrases,{before_start:['Antes del inicio actualizado','Before updated start','변경된 시작 전'],history_start:['Inicio de producción','Production start','생산 시작'],history_capture:['Capturado el','Captured at','기록 시간']});
Object.assign(phrases,{edit_time_hint:['Puedes corregir la cantidad y la hora a la que corresponde la producción. Se conserva la hora original de captura.','Correct the quantity and the production report time. The original save time is retained.','수량과 생산 기준 시간을 수정할 수 있습니다. 최초 저장 시간은 보관됩니다.']});
export function registerLive(i18n){['es','en','ko'].forEach((lang,index)=>i18n.addResourceBundle(lang,'translation',Object.fromEntries(Object.entries(phrases).map(([key,values])=>['pl_'+key,values[index]])),true,true));registerDowntime(i18n);}


SRC 
