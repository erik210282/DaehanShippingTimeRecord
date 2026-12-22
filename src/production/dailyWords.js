const words={
 "pr_save_draft": ["Guardar Borrador", "Save Draft", "초안 저장"],
 "dx_lots_title": ["Lotes De Materia Prima", "Raw Material Lot Number", "원자재 로트 번호"],
 "dx_lots_no_materials": ["Esta estación no tiene materiales asignados. Configúralos en Catálogos → Estaciones de trabajo.", "No materials are assigned to this workstation. Configure them in Catalogs → Workstations.", "이 작업대에 배정된 자재가 없습니다. 카탈로그 → 작업대에서 설정하세요."],
 "dx_lots_add": ["Agregar Lote", "Add Lot", "로트 추가"],
 "dx_lots_part": ["Número De Parte", "Part Number", "부품 번호"],
 "dx_lots_number": ["Número De Lote", "Lot Number", "로트 번호"],
 "dx_lots_qty": ["Cantidad", "Quantity", "수량"],
 "dx_lots_remove": ["Eliminar Lote", "Remove Lot", "로트 삭제"],
 "dx_lots_invalid": ["Revisa el número de parte, lote y cantidad positiva de materia prima.", "Enter a valid part number, lot number and positive raw material quantity.", "원자재 부품 번호, 로트 번호 및 양수 수량을 확인하세요."],
 "dx_date_hint": ["Usa fecha AAAA-MM-DD.", "Use YYYY-MM-DD dates.", "날짜는 YYYY-MM-DD 형식으로 입력하세요."],

 "dx_carryover": ["Piezas sin empacar de turnos anteriores", "Unpacked pieces from previous shifts", "이전 교대 미포장 수량"],
 "dx_carryover_used": ["Remanente usado en cajas", "Carryover used in boxes", "박스에 사용한 이월 수량"],
 "dx_carryover_changed": ["El saldo de piezas sin empacar cambió o es insuficiente. Devuelve el reporte a borrador y ajusta el remanente antes de confirmarlo.", "The unpacked balance changed or is insufficient. Return the report to draft and adjust the carryover before confirming it.", "미포장 잔량이 변경되었거나 부족합니다. 보고서를 초안으로 돌린 후 이월 수량을 조정하세요."],
 "dx_time_hint": [
  "Captura la hora como 1000 (10:00), en formato de 24 hrs.",
  "Enter time as 1000 (10:00), using the 24-hour format.",
  "시간은 24시간 형식으로 입력하세요. 예: 1000 (10:00)."
 ],
 "dx_extra": [
  "Tiempo Extra",
  "Extra Time",
  "추가 작업 시간"
 ],
 "dx_extra_hint": [
  "Registra los minutos extra por persona antes, durante o después del turno. Solo se suman a las horas de personal, sin modificar los paros de máquina.",
  "Record extra minutes per person before, during or after the shift. They add to labor hours only, without changing machine downtime.",
  "근무 전, 중, 후의 추가 근무 시간과 인원을 입력하세요. 인력 시간에만 추가되며 기계 정지 시간은 변경되지 않습니다."
 ],
 "dx_minutes": [
  "Minutos",
  "Minutes",
  "분"
 ],
 "dx_people": [
  "Personas",
  "People",
  "인원"
 ],
 "dx_extra_invalid": [
  "Revisa los minutos y las personas del tiempo extra.",
  "Check extra minutes and people.",
  "추가 시간과 인원을 확인하세요."
 ],
 "dx_more_packing": [
  "Otro Tipo De Empaque",
  "Another Packing Type",
  "포장 유형 추가"
 ],
 "dx_packing_invalid": [
  "Selecciona tipos de empaque distintos y cajas completas válidas; el total no puede superar las piezas buenas.",
  "Choose distinct packing types and valid complete box counts; the total cannot exceed good pieces.",
  "서로 다른 포장 유형과 올바른 완성 상자 수를 선택하세요. 총 수량은 양품 수량을 초과할 수 없습니다."
 ],
 "dx_missing_title": [
  "Partes De La Misma Máquina",
  "Parts On The Same Machine",
  "동일 기계의 제품"
 ],
 "dx_missing_hint": [
  "Hay partes sin reporte listo, sin avance o sin finalizar. ¿Quieres agregarlas para completarlas o procesar solo las disponibles? Las cantidades pendientes deben capturarse antes de enviar.",
  "Some parts have no ready report, no progress, or are unfinished. Add them to complete their details, or process only the available parts. Missing quantities must be entered before submission.",
  "일부 제품은 보고서나 실적이 없거나 완료되지 않았습니다. 추가하여 작성하거나 준비된 제품만 처리하세요. 제출 전에 미입력 수량을 입력해야 합니다."
 ],
 "dx_add_parts": [
  "Agregar Partes Seleccionadas",
  "Add Selected Parts",
  "선택 제품 추가"
 ],
 "dx_only_ready": [
  "Solo Procesar Disponibles",
  "Process Available Parts Only",
  "준비된 제품만 처리"
 ],
 "pp_print_facilitator": ["Facilitador", "Facilitator", "진행 담당자"],
 "pp_print_supervisor": ["Supervisor", "Supervisor", "감독자"],
 "pp_print_shift": ["Turno", "Shift", "근무조"],
 "dt_day_shift": ["Turno de día", "Day shift", "주간조"],
 "dt_night_shift": ["Turno de noche", "Night shift", "야간조"],
 "dx_grouped": [
  "Los reportes con el mismo horario, personal y downtime se imprimen juntos. Los datos diferentes generan hojas separadas.",
  "Reports with matching shift times, staff and downtime print together. Different data generates separate sheets.",
  "근무 시간, 인원 및 비가동 시간이 동일한 보고서는 함께 출력되며 다른 데이터는 별도 페이지로 출력됩니다."
 ]
};export function registerDailyDetails(i18n){for(const [index,lang]of ['es','en','ko'].entries())i18n.addResourceBundle(lang,'translation',Object.fromEntries(Object.entries(words).map(([key,v])=>[key,v[index]])),true,true);}
