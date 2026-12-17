import {userCsvTable} from '../businessCsv.mjs';
import {departmentOperators} from '../shipping/departmentOperators.mjs';
import CaptureDateTime from '../components/CaptureDateTime';
import {formatRecordInput,recordTimes} from '../shipping/recordTimes.mjs';
import {uiTitle} from '../components/actionTheme.mjs';
import {useShippingForceText} from "../shipping/forceFinish";
import NativeShippingTableHint from "../components/NativeShippingTableHint";
import {saveShippingFile} from '../nativeShippingBridge';
import {useLiveVersion} from '../useLiveVersion';
import React, { useEffect, useState, useRef, useCallback } from "react";
import Modal from "react-modal";
import Papa from "papaparse";
import { useTranslation } from "react-i18next";
import { isAfter, isBefore, format } from "date-fns";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { supabase } from "../supabase/client";
import { isShippingVerified, legacyShippingCapture } from "../utils/shippingValidation";
import {
  DSInput,
  DSSelect,
  BtnPrimary,
  BtnSecondary,
  BtnEditDark,
  BtnTinyRound,
  BtnDanger,
  DSDate,
  TextAreaStyle,
  TablePagination,
} from "../components/controls";

Modal.setAppElement("#root");

const nextLocalDay = value => {const d=new Date(value+"T00:00:00");d.setDate(d.getDate()+1);return d.toISOString();};
const roundMinutes = (value) => Math.round(value * 100) / 100;
const labelLastFour = (value) => String(value || "").match(/\d{4}$/)?.[0] || "—";
const formatRecordDate = (date, language) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return ["—", "—"];
  return [
    date.toLocaleDateString(language),
    date.toLocaleTimeString(language, { hour: "numeric", minute: "2-digit", second: "2-digit" }),
  ];
};

export default function Registros() {
 const f=useShippingForceText();
 const liveVersion=useLiveVersion('Registros');

  const { t, i18n } = useTranslation();

  const [registros, setRegistros] = useState([]);
  const [filtrados, setFiltrados] = useState([]);

  const [actividadFiltro, setActividadFiltro] = useState([]);
  const [productoFiltro, setProductoFiltro] = useState([]);
  const [operadorFiltro, setOperadorFiltro] = useState([]);
  const [busquedaTexto, setBusquedaTexto] = useState("");
  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");
  const [errorFecha, setErrorFecha] = useState("");
  const [errorBusqueda, setErrorBusqueda] = useState("");

  const [modalAbierto, setModalAbierto] = useState(false);
  const [registroActual, setRegistroActual] = useState(null);
  const [lineasRegistro, setLineasRegistro] = useState([]);
  const [esNuevo, setEsNuevo] = useState(false);
  const [saving, setSaving] = useState(false);

  const [mapaActividades, setMapaActividades] = useState({});
  const [mapaProductos, setMapaProductos] = useState({});
  const [mapaOperadores, setMapaOperadores] = useState({});

  const [selectActividades, setSelectActividades] = useState([]);
  const [selectProductos, setSelectProductos] = useState([]);
  const [selectOperadores, setSelectOperadores] = useState([]);
  const [operadoresCatalogo, setOperadoresCatalogo] = useState([]);

  const [registroAEliminar, setRegistroAEliminar] = useState(null);

  const [totalRows,setTotalRows]=useState(0),[loadingRecords,setLoadingRecords]=useState(true),[recordsError,setRecordsError]=useState(""),[exporting,setExporting]=useState(false);
  const querySeq=useRef(0),mounted=useRef(true),recordsRequest=useRef(null);
  const loadedPageRef=useRef(null);
  const [loadedPageKey,setLoadedPageKey]=useState(null);
  const [queryKey,setQueryKey]=useState("{}");
  const filtersKey=JSON.stringify({activities:actividadFiltro.map(x=>x.value),products:productoFiltro.map(x=>x.value),operators:operadorFiltro.map(x=>x.value),search:busquedaTexto.trim(),from:fechaDesde?new Date(fechaDesde+"T00:00:00").toISOString():null,to:fechaHasta?nextLocalDay(fechaHasta):null});
  useEffect(()=>{
    ++querySeq.current;
    recordsRequest.current?.abort();
    loadedPageRef.current=null;setLoadedPageKey(null);
    setRegistros([]);setFiltrados([]);setTotalRows(0);setRecordsError("");setLoadingRecords(true);
    const timer=setTimeout(()=>{setQueryKey(filtersKey);setPage(1);},250);
    return()=>clearTimeout(timer);
  },[filtersKey]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const pageKey=JSON.stringify([queryKey,page,pageSize]);

  useEffect(() => {
    if (!modalAbierto || esNuevo || !registroActual?.originalIdx) return;
    let activo = true;
    setLineasRegistro([]);
    supabase.from("shipping_lines")
      .select("producto, idx_line, primera_etiqueta")
      .eq("idx", registroActual.originalIdx)
      .then(({ data, error }) => {
        if (activo && !error) setLineasRegistro(data || []);
      });
    return () => { activo = false; };
  }, [modalAbierto, esNuevo, registroActual?.originalIdx]);

  const parseFecha = (fecha) => {
    if (!fecha) return null;
    if (typeof fecha === "string" || typeof fecha === "number") {
      const parsed = new Date(fecha);
      return isNaN(parsed) ? null : parsed;
    }
    return new Date(fecha); // Supabase ya devuelve ISO strings o Date
  };

const cargarCatalogos = async () => {
  try {
    const [{ data: actData, error: actErr }, { data: prodData, error: prodErr }, { data: opData, error: opErr }, {data: assignedOps, error: assignedErr}] =
      await Promise.all([
        supabase.from("actividades").select("id, nombre"),
        supabase.from("productos").select("id, nombre"),
        supabase.from("operadores").select("id, nombre, activo, inactive_since"),
        departmentOperators(supabase,'shipping'),
      ]);

    if (actErr) console.error("[Registros] Error Actividades", actErr);
    if (prodErr) console.error("[Registros] Error Productos", prodErr);
    if (assignedErr) {setSelectOperadores([]);throw assignedErr;}
    if (opErr) console.error("[Registros] Error Operadores", opErr);

    const actividades = {};
    const productos = {};
    const operadores = {};

    actData?.forEach((doc) => (actividades[doc.id] = doc.nombre));
    prodData?.forEach((doc) => (productos[doc.id] = doc.nombre));
    opData?.forEach((doc) => (operadores[doc.id] = doc.nombre));

    setMapaActividades(actividades);
    setMapaProductos(productos);
    setMapaOperadores(operadores);
    setOperadoresCatalogo(opData || []);

    setSelectActividades(
      actData
        ?.filter((doc) => doc.activo !== false)
        .map((doc) => ({ value: doc.id, label: doc.nombre }))
        .sort((a, b) => a.label.localeCompare(b.label)) || []
    );

    setSelectProductos(
      prodData
        ?.filter((doc) => doc.activo !== false)
        .map((doc) => ({ value: doc.id, label: doc.nombre }))
        .sort((a, b) => a.label.localeCompare(b.label)) || []
    );

    setSelectOperadores(
      assignedOps
        ?.filter((doc) => doc.activo === true)
        .map((doc) => ({ value: doc.id, label: doc.nombre }))
        .sort((a, b) => a.label.localeCompare(b.label)) || []
    );
  } catch (e) {
  }
};

const shapeRecords=(result)=>(result.records||[]).map(doc=>({...doc,idx:doc.idx||"",shipping_capture:result.captures?.[doc.id]||legacyShippingCapture(doc),operadores:Array.isArray(doc.operadores)?doc.operadores:[],horaInicio:parseFecha(doc.hora_inicio),horaFin:parseFecha(doc.hora_fin),duracion:doc.duracion??""}));
const actualizarRegistros=useCallback(async()=>{
 if(queryKey!==filtersKey)return;
 recordsRequest.current?.abort();
 const controller=new AbortController();recordsRequest.current=controller;
 // A live update of the same page is a background refresh, not a new load.
 const background=loadedPageRef.current===pageKey;
 const seq=++querySeq.current;
 if(!background){setLoadingRecords(true);setRecordsError("");}
 try{
  const {data,error}=await supabase.rpc("shipping_records_page",{p_page:page,p_page_size:pageSize,p_filters:JSON.parse(queryKey)}).abortSignal(controller.signal);
  if(error)throw error;
  if(!mounted.current||seq!==querySeq.current)return;
  const resolvedPage=Number(data.page)||page;
  const resolvedKey=JSON.stringify([queryKey,resolvedPage,pageSize]);
  const rows=shapeRecords(data);
  loadedPageRef.current=resolvedKey;setLoadedPageKey(resolvedKey);
  setRegistros(rows);setFiltrados(rows);setTotalRows(data.total||0);setRecordsError("");
  if(resolvedPage!==page)setPage(resolvedPage);
 }catch(error){
  if(mounted.current&&seq===querySeq.current&&!controller.signal.aborted&&!background){
   loadedPageRef.current=null;setLoadedPageKey(null);
   setRegistros([]);setFiltrados([]);setTotalRows(0);setRecordsError(error.message||t("shipping_captures_error"));
  }
  // A temporary background read failure must not empty the table; the next
  // realtime notification or fallback poll will retry automatically.
 }
 finally{if(mounted.current&&seq===querySeq.current)setLoadingRecords(false);}
},[page,pageSize,pageKey,queryKey,filtersKey,t]);
useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;++querySeq.current;recordsRequest.current?.abort();};},[]);
useEffect(()=>{actualizarRegistros();},[actualizarRegistros,liveVersion]);
useEffect(()=>{
 cargarCatalogos();
 const wake=()=>{if(document.visibilityState==="visible")cargarCatalogos();};
 window.addEventListener("focus",wake);return()=>window.removeEventListener("focus",wake);
},[liveVersion]);
  useEffect(() => {
  if (errorFecha) {
    setErrorFecha(t("invalid_date_range")); // Vuelve a traducir el error al cambiar idioma
  }
}, [i18n.language]);

useEffect(() => {
  if (fechaDesde && fechaHasta) {
    const desde = new Date(fechaDesde);
    const hasta = new Date(fechaHasta);
    hasta.setHours(23, 59, 59, 999);

    if (desde > hasta) {
      setErrorFecha(t("invalid_date_range"));
    } else {
      setErrorFecha("");
    }
  }
}, [fechaDesde, fechaHasta, t]);

 const abrirModal = (registro) => {
  setLineasRegistro([]);
  if (registro) {
    setRegistroActual({
      ...registro,
      originalIdx: registro.idx,
      notas: registro.comentario_actividad ?? registro.notas ?? "",
      productos: Array.isArray(registro.productos)
        ? registro.productos
        : [{ producto: registro.producto, cantidad: registro.cantidad }],
      horaInicio: formatRecordInput(registro.hora_inicio),
      horaFin: formatRecordInput(registro.hora_fin),
      pausa_total: registro.pausa_total ?? 0,
      shipping_edit: {
        etiqueta_inicio: registro.shipping_capture?.etiqueta_inicio || "",
        etiqueta_fin: registro.shipping_capture?.etiqueta_fin || "",
        puerta: registro.shipping_capture?.puerta || "",
        puerta_fin: registro.shipping_capture?.puerta_fin || "",
        trailer: registro.shipping_capture?.trailer || "",
        trailer_fin: registro.shipping_capture?.trailer_fin || "",
      },
    });
    setEsNuevo(false);
  } else {
    setRegistroActual({
      idx: "",
      actividad: "",
      productos: [{ producto: "", cantidad: "" }],
      operadores: [],
      cantidad: "",
      horaInicio: "",
      horaFin: "",
      duracion: "", 
      pausa_total: 0,
      notas: "",
    });
    setEsNuevo(true);
  }
  setModalAbierto(true);
};

 const cambiarFechaRegistro = (campo, value) => {
   setRegistroActual((actual) => {
     const nuevo = { ...actual, [campo]: value };
     const {elapsed} = recordTimes(nuevo);
     if (elapsed !== null) {
       const paused = Math.min(elapsed, Math.max(0, Number(nuevo.pausa_total) || 0));
       nuevo.pausa_total = roundMinutes(paused);
       nuevo.duracion = roundMinutes(elapsed - paused);
     }
     return nuevo;
   });
 };

 const cambiarMinutosRegistro = (campo, value) => {
   setRegistroActual((actual) => {
     const {elapsed} = recordTimes(actual);
     const numeric = value === "" ? "" : Math.max(0, Number(value));
     const nuevo = { ...actual, [campo]: numeric };
     if (elapsed !== null && numeric !== "") {
       if (campo === "duracion") nuevo.pausa_total = roundMinutes(Math.max(0, elapsed - numeric));
       else nuevo.duracion = roundMinutes(Math.max(0, elapsed - numeric));
     }
     return nuevo;
   });
 };

 const cambiarCaptura = (campo, value) => setRegistroActual((actual) => ({
   ...actual,
   shipping_edit: { ...actual.shipping_edit, [campo]: value.toUpperCase() },
 }));

 const operadoresEditables = [...selectOperadores];
 if (!esNuevo && registroActual?.estado === "finalizada") {
   operadoresCatalogo.forEach((op) => {
     if (operadoresEditables.some((option) => option.value === op.id)) return;
     const yaRegistrado = registroActual.operadores?.includes(op.id);
     if (yaRegistrado) {
       operadoresEditables.push({ value: op.id, label: op.nombre });
     }
   });
 }

  const eliminarRegistro = async (id) => {
  try {
    const { error } = await supabase
      .from("actividades_realizadas")
      .delete()
      .eq("id", id);

    // Reemplazo de trackedDeleteDoc (puedes adaptarlo a tu sistema si lo tienes en Supabase)
    if (error) throw error;

    setRegistros(registros.filter((r) => r.id !== id));
    toast.success(t("delete_success"));
  } catch (e) {
    toast.error(t("error_deleting"));
  }
};

 const guardarRegistro = async () => {
   if (saving) return;
   const {
    idx,
    actividad,
    productos,
    operadores,
    notas,
    horaInicio,
    horaFin,
     duracion,
     pausa_total,
  } = registroActual;

  if (
    !idx ||
    !actividad ||
    !productos.length ||
    !operadores.length ||
    !horaInicio ||
    !horaFin ||
     duracion === "" || duracion === null
  ) {
    toast.error(t("fill_all_fields"));
    return;
  }

  const productosLimpios = productos.map((p) => ({
    ...p,
    producto: p.producto,
    cantidad: Number(p.cantidad),
  }));

  if (
    productosLimpios.some(
      (p) => !p.producto || isNaN(p.cantidad) || p.cantidad <= 0
    )
  ) {
    toast.error(t("fill_all_fields"));
    return;
  }

  const productosDuplicados = productosLimpios
    .map((p) => p.producto)
    .filter((v, i, a) => a.indexOf(v) !== i);

  if (productosDuplicados.length > 0) {
    toast.error(t("no_duplicate_products"));
    return;
  }

  const {start,end,elapsed}=recordTimes(registroActual);
  if (!esNuevo) {
    const duplicado = registros.some(
      (r) =>
        r.id !== registroActual.id &&
        r.actividad === actividad &&
        JSON.stringify((r.operadores || []).sort()) ===
          JSON.stringify([...operadores].sort()) &&
        new Date(r.hora_inicio).getTime() === new Date(start).getTime() &&
        new Date(r.hora_fin).getTime() === new Date(end).getTime()
    );

    if (duplicado) {
      toast.error(t("no_duplicate_activity"));
      return;
    }
  }

  if (!start || !end || elapsed === null) {
    toast.error(t("invalid_time_range"));
    return;
  }
  if (elapsed === null || !Number.isFinite(Number(duracion)) ||
      !Number.isFinite(Number(pausa_total)) || Number(duracion) < 0 ||
      Number(pausa_total) < 0 || Number(duracion) > elapsed + 0.01 ||
      Number(pausa_total) > elapsed + 0.01) {
    toast.error(t("invalid_duration_pause"));
    return;
  }

  const data = {
    idx,
    actividad,
    productos: productosLimpios,
    operadores,
    instrucciones_supervisor: registroActual.instrucciones_supervisor ?? "",
    notas: notas || "",
    hora_inicio: start,
    hora_fin: end,
    duracion: Number(duracion),
    pausa_total: Number(pausa_total),
    ...(!esNuevo && registroActual.comentario_actividad !== null &&
      registroActual.comentario_actividad !== undefined
      ? { comentario_actividad: notas || "" }
      : {}),
  };

  setSaving(true);
  try {
    if (esNuevo) {
      const { error } = await supabase
        .from("actividades_realizadas")
        .insert([data]);
      if (error) throw error;
    } else {
      const { error } = await supabase.rpc("shipping_supervisor_edit_record", {
        p_actividad: registroActual.id,
        p_record: data,
        p_capture: registroActual.shipping_edit,
      });
      if (error) throw error;
    }

    await actualizarRegistros();
    toast.success(t("save_success"));
    setModalAbierto(false);
  } catch (error) {
    toast.error(error.message || t("error_saving"));
  } finally {
    setSaving(false);
  }
};

  const exportarCSV = async () => {
  if(exporting)return;setExporting(true);
  try{
  const all=[];
  for(let number=1;;number++){
   const {data,error}=await supabase.rpc("shipping_records_page",{p_page:number,p_page_size:1000,p_filters:JSON.parse(queryKey)});
   if(error)throw error;all.push(...shapeRecords(data));
   if(all.length>=data.total||!data.records.length)break;
  }
  const datosCSV = all.flatMap((d) => {
    const inicio = new Date(d.horaInicio);
    const fin = new Date(d.horaFin);

    return (Array.isArray(d.productos)&&d.productos.length ? d.productos : [{ producto: d.producto, cantidad: d.cantidad }]).map((p) => ({
      [t("idx")]: d.idx || "N/A",
      [t("activity")]: mapaActividades[d.actividad] || "",
      [t("product")]: mapaProductos[p.producto] || "",
      [t("operator")]: Array.isArray(d.operadores)
        ? d.operadores.map((id) => mapaOperadores[id] || "").join(", ")
        : "",
      [t("amount")]: p.cantidad,
      [t("start_time")]: Number.isNaN(inicio.getTime())?"":inicio.toLocaleString(),
      [t("end_time")]: Number.isNaN(fin.getTime())?"":fin.toLocaleString(),
      [t("duration_min")]: d.duracion!=null&&d.duracion!=="" ? Math.round(d.duracion) : "",
      [t("pausas")]: typeof d.pausa_total === "number" ? Math.round(d.pausa_total) : "-",
      [t("notes")]: d.comentario_actividad ?? d.notas ?? "N/A",
      ["Supervisor instructions"]: d.instrucciones_supervisor || "",
      [t("shipping_start_label")]: d.shipping_capture?.etiqueta_inicio || "",
      [t("shipping_end_label")]: d.shipping_capture?.etiqueta_fin || "",
      [t("shipping_trailer_start")]: d.shipping_capture?.trailer || "",
      [t("shipping_trailer_end")]: d.shipping_capture?.trailer_fin || "",
      [t("shipping_door_start")]: d.shipping_capture?.puerta || "",
      [t("shipping_door_end")]: d.shipping_capture?.puerta_fin || "",
      [t("shipping_validation")]: d.force_review_pending ? f("pending") : d.shipping_capture
        ? (isShippingVerified(d, d.shipping_capture, mapaActividades[d.actividad])
          ? t("shipping_verified") : (d.force_review_pending?f("pending"):t("shipping_pending_verification")))
        : "",
    }));
  });

  const csv = Papa.unparse(userCsvTable(datosCSV),{escapeFormulae:true});
  const blob = new Blob(['\ufeff'+csv], { type: "text/csv;charset=utf-8;" });
  try { await saveShippingFile(blob, "registros.csv"); } catch(error) { toast.error(error.message); return; }

  toast.success(t("export_success") || "CSV exportado correctamente");
  }catch(error){toast.error(error.message||t("shipping_captures_error"));}finally{setExporting(false);}
};

  // ==========================
  // Paginado: cálculo de filas
  // ==========================
  const totalPages = Math.max(1, Math.ceil((totalRows || 0) / pageSize));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  const visiblePage = loadedPageKey===pageKey && filtersKey===queryKey;
  const initialLoading = !visiblePage && (loadingRecords || filtersKey!==queryKey);
  const filasPagina = visiblePage ? filtrados : [];

  return (
    <div className="page-container page-container--fluid shipping-page shipping-records">
      <div className="card">
      <h2>{uiTitle(t("records"))}</h2>{initialLoading&&<p role="status">{t("loading")}</p>}{recordsError&&<p role="alert">{recordsError}</p>}

      <div>
          <div className="records-filter-toolbar"><div className="shipping-filters" style={{ display: "flex", gap: "10px", marginBottom: "10px" }}>
            <DSInput placeholder={t("search")} value={busquedaTexto} onChange={(e) => setBusquedaTexto(e.target.value)} />
            {errorBusqueda && <p style={{ color: "red" }}>{errorBusqueda}</p>}
            <DSDate value={fechaDesde} onChange={(e) => setFechaDesde(e.target.value)} />
            <DSDate value={fechaHasta} onChange={(e) => setFechaHasta(e.target.value)} />
            {errorFecha && <p style={{ color: "red" }}>{errorFecha}</p>}
          </div>

          <div className="shipping-filters" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(150px, 1fr))", gap: "10px", marginBottom: "10px"}}>
            <DSSelect classNamePrefix="shipping-select" isMulti options={selectActividades} value={actividadFiltro} onChange={setActividadFiltro} placeholder={t("select_activity")} />
            <DSSelect classNamePrefix="shipping-select" isMulti options={selectProductos} value={productoFiltro} onChange={setProductoFiltro} placeholder={t("select_product")} />
            <DSSelect classNamePrefix="shipping-select" isMulti options={selectOperadores} value={operadorFiltro} onChange={setOperadorFiltro} placeholder={t("select_operators")} />
          </div>

          <div className="shipping-filter-actions shipping-filters" style={{ display: "flex", gap: "10px", marginBottom: "10px" }}>
            <BtnSecondary intent="neutral" data-record-action="clear" onClick={() => {
              setActividadFiltro([]); setProductoFiltro([]); setOperadorFiltro([]);
              setBusquedaTexto(""); setFechaDesde(""); setFechaHasta("");
            }}>{t("clear_filters")}</BtnSecondary>
            <BtnSecondary intent="neutral" data-record-action="export" disabled={exporting||!visiblePage} onClick={exportarCSV}>{t("export_csv")}</BtnSecondary>
            <BtnPrimary intent="create" data-record-action="new" onClick={() => abrirModal()}>
              ➕ {t("add_record")}
            </BtnPrimary>        
          </div>  

          </div><NativeShippingTableHint/>
        <div className="table-wrap shipping-table-scroll">
            <table className="table records-table">
              <colgroup>
                {[6, 5, 8, 4, 9, 8, 8, 6, 9, 7, 8, 6, 11, 5].map((width, i) =>
                  <col key={i} style={{ width: `${width}%` }} />)}
              </colgroup>
              <thead>
                <tr>
                  <th>{uiTitle(t("idx"))}</th>
                  <th>{uiTitle(t("activity"))}</th>
                  <th>{uiTitle(t("product"))}</th>
                  <th>{uiTitle(t("amount"))}</th>
                  <th>{uiTitle(t("operator"))}</th>
                  <th>{uiTitle(t("start_time"))}</th>
                  <th>{uiTitle(t("end_time"))}</th>
                   <th>{uiTitle(t("duration_pause_short"))}</th>
                   <th>{uiTitle(t("shipping_labels"))}</th>
                   <th>{uiTitle(t("shipping_door"))}</th>
                   <th>{uiTitle(t("shipping_trailer"))}</th>
                  <th>{uiTitle(t("shipping_validation"))}</th>
                  <th>{uiTitle(t("notes"))}</th>
                  <th>{uiTitle(t("actions"))}</th>
                </tr>
              </thead>
              <tbody>
                {filasPagina.map((r) => {
                  const inicio = new Date(r.horaInicio);
                  const fin = new Date(r.horaFin);
                   const captura = r.shipping_capture;
                   const validado = captura && isShippingVerified(r, captura, mapaActividades[r.actividad]);
                   const startParts = formatRecordDate(inicio, i18n.language);
                   const endParts = formatRecordDate(fin, i18n.language);
                   return (
                     <tr key={r.id}>
                       <td className="records-nowrap" title={r.idx}>{r.idx || "N/A"}</td>
                      <td>{mapaActividades[r.actividad] || `ID: ${r.actividad}`}</td>
                     <td>
                      {Array.isArray(r.productos)
                        ? r.productos.map((p, i) => (
                            <div key={i}>{mapaProductos[p.producto] || ""}</div>
                          ))
                        : mapaProductos[r.producto]}
                    </td>
                    <td className="records-amount">
                      {Array.isArray(r.productos)
                        ? r.productos.map((p, i) => (
                            <div key={i}>{p.cantidad}</div>
                          ))
                        : r.cantidad}
                    </td>
                      <td>{r.operadores && Array.isArray(r.operadores) ? r.operadores.map((id) => mapaOperadores[id] || "").join(", ") : "N/A"}</td>
                       <td className="records-date"><div>{startParts[0]}</div><div>{startParts[1]}</div></td>
                       <td className="records-date"><div>{endParts[0]}</div><div>{endParts[1]}</div></td>
                       <td className="records-nowrap" title={`${r.duracion ?? "—"} / ${r.pausa_total ?? "—"} min`}>
                         {r.duracion === null || r.duracion === undefined ? "—" : Math.round(r.duracion)}
                         m ({r.pausa_total === null || r.pausa_total === undefined
                           ? "—" : Math.round(r.pausa_total)}m)
                       </td>
                       <td className="records-labels">
                         {captura?.etiqueta_inicio || captura?.etiqueta_fin ? (
                           <>
                             <div>{t("shipping_start_label")}: {labelLastFour(captura.etiqueta_inicio)}</div>
                             <div>{t("shipping_end_label")}: {labelLastFour(captura.etiqueta_fin)}</div>
                           </>
                         ) : "—"}
                       </td>
                       <td className="records-nowrap" title={[captura?.puerta, captura?.puerta_fin].filter(Boolean).join(" → ")}>{captura?.puerta || captura?.puerta_fin
                         ? captura.puerta_fin && captura.puerta && captura.puerta_fin !== captura.puerta
                           ? `${captura.puerta} → ${captura.puerta_fin}` : captura.puerta
                             || captura.puerta_fin
                         : "—"}</td>
                       <td className="records-nowrap" title={[captura?.trailer, captura?.trailer_fin].filter(Boolean).join(" → ")}>{captura?.trailer || captura?.trailer_fin
                         ? captura.trailer_fin && captura.trailer && captura.trailer_fin !== captura.trailer
                           ? `${captura.trailer} → ${captura.trailer_fin}` : captura.trailer
                             || captura.trailer_fin
                         : "—"}</td>
                      <td>{r.force_review_pending ? <strong style={{color:"#b45309"}}>{f("pending")}</strong> : captura ? (
                        <strong style={{ color: validado ? "#166534" : "#b45309" }}>
                          {validado ? `✓ ${t("shipping_verified")}` : (r.force_review_pending?f("pending"):t("shipping_pending_verification"))}
                        </strong>
                      ) : "—"}</td>
                       <td title={[r.instrucciones_supervisor, r.comentario_actividad ?? r.notas].filter(Boolean).join(" | ")}>
                         <div className="records-note">
                         {r.instrucciones_supervisor && (
                           <div><strong>Supervisor:</strong> {r.instrucciones_supervisor}</div>
                         )}
                         <div>{r.comentario_actividad ?? r.notas ?? "-"}</div>
                         </div>
                       </td>
                       <td>
                         <div className="records-actions">
                           <BtnEditDark intent="neutral" style={{ width: "100%", padding: "4px 2px" }} onClick={() => abrirModal(r)}>{t("edit")}</BtnEditDark>
                           <BtnDanger intent="danger" style={{ width: "100%", padding: "4px 2px" }}
                            onClick={() => setRegistroAEliminar(r)}
                          >
                            {t("delete")}
                          </BtnDanger >
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <TablePagination
              totalRows={totalRows}
              page={currentPage}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}              
              pageSizeOptions={[25, 50, 100, 200]}
            />
          </div>
        </div>
    
        <Modal isOpen={modalAbierto} onRequestClose={() => setModalAbierto(false)}
          style={{
            content: {
              width: "70%",         
              maxWidth: "100%",    
              margin: "0 auto",
            }
          }}
          >
          <h3>{esNuevo ? uiTitle(t("add")) : uiTitle(t("edit"))}</h3>

          <DSInput
            type="text"
            placeholder={t("idx")}
            value={registroActual?.idx}
            onChange={(e) => setRegistroActual({ ...registroActual, idx: e.target.value })}
          />
          {!esNuevo && registroActual?.originalIdx && registroActual.idx.trim() !== registroActual.originalIdx.trim() && (
            <p role="status" style={{margin:"6px 0 12px",color:"#64748b",fontSize:13}}>
              {({es:"Al guardar, se corregirá el IDX de todo el embarque, incluidas las actividades y etiquetas.",en:"Saving will correct the IDX for the entire shipment, including activities and labels.",ko:"저장하면 활동 및 라벨을 포함한 전체 출하의 IDX가 수정됩니다."})[i18n.language?.slice(0,2)] || "Saving will correct the IDX for the entire shipment, including activities and labels."}
            </p>
          )}

          <DSSelect options={selectActividades} value={selectActividades.find((i) => i.value === registroActual?.actividad)} onChange={(e) => setRegistroActual({ ...registroActual, actividad: e.value })} placeholder={t("select_activity")} />

          <label style={{ display: "block", marginTop: 12 }}>
            {t("task_supervisor_instructions_placeholder")}
            <TextAreaStyle
              aria-label={t("task_supervisor_instructions_placeholder")}
              value={registroActual?.instrucciones_supervisor ?? ""}
              onChange={(e) => setRegistroActual({ ...registroActual, instrucciones_supervisor: e.target.value })}
              rows={3}
              style={{ display: "block", marginTop: 6, marginBottom: 12, minHeight: 90, width: "100%" }}
            />
          </label>

          {registroActual?.productos?.map((p, index) => (
            <div key={index} style={{ display: "flex", gap: "10px", marginTop: "10px", flexWrap: "wrap" }}>
              <DSSelect
                options={selectProductos}
                value={selectProductos.find((opt) => opt.value === p.producto) || null}
                onChange={(e) => {
                  const nuevos = [...registroActual.productos];
                  nuevos[index].producto = e.value;
                  setRegistroActual({ ...registroActual, productos: nuevos });
                }}
                placeholder={t("select_product")}
                styles={{ container: (base) => ({ ...base, flex: 1 }) }}
              />
              <DSInput
                type="number"
                placeholder={t("amount")}
                value={p.cantidad}
                onChange={(e) => {
                  const nuevos = [...registroActual.productos];
                  nuevos[index].cantidad = e.target.value;
                  setRegistroActual({ ...registroActual, productos: nuevos });
                }}
                style={{ maxWidth: 160 }}
              />
              {!esNuevo && ["stage", "label", "scan", "load"].includes(
                mapaActividades[registroActual?.actividad]?.toLowerCase().trim()
              ) && (p.idx_line || p.primera_etiqueta || lineasRegistro.some(
                (linea) => String(linea.producto) === String(p.producto)
              )) && (
                <>
                  <DSInput type="text" readOnly
                    aria-label={uiTitle(t("task_idx_suffix_placeholder"))}
                    value={lineasRegistro.find((linea) => String(linea.producto) === String(p.producto))?.idx_line || p.idx_line || ""}
                    style={{ width: 125 }} />
                  <DSInput type="text" readOnly
                    aria-label={uiTitle(t("task_first_label_placeholder"))}
                    value={lineasRegistro.find((linea) => String(linea.producto) === String(p.producto))?.primera_etiqueta || p.primera_etiqueta || ""}
                    style={{ width: 210 }} />
                </>
              )}
              {index > 0 && (
                <BtnTinyRound type="button" onClick={() => {
                  const nuevos = registroActual.productos.filter((_, i) => i !== index);
                  setRegistroActual({ ...registroActual, productos: nuevos });
                }}
                >✖</BtnTinyRound>
              )}
            </div>
          ))}
          <BtnSecondary intent="create" type="button"
            onClick={() => setRegistroActual({
              ...registroActual,
              productos: [...registroActual.productos, { producto: "", cantidad: "" }],
            })}
            style={{ marginTop: "10px" }}
          >
            ➕ {t("add_product")}
          </BtnSecondary>
           {!esNuevo && (
             <div className="records-shipping-editor">
               <h4>{uiTitle(t("shipping_capture_details"))}</h4><p>{f("review")}</p>
               <div className="records-edit-grid">
                 {[
                   ["etiqueta_inicio", "shipping_start_label"],
                   ["etiqueta_fin", "shipping_end_label"],
                   ["puerta", "shipping_door_start"],
                   ["puerta_fin", "shipping_door_end"],
                   ["trailer", "shipping_trailer_start"],
                   ["trailer_fin", "shipping_trailer_end"],
                 ].map(([campo, translation]) => (
                   <label key={campo}>{t(translation)}
                     <DSInput type="text" value={registroActual?.shipping_edit?.[campo] || ""}
                       onChange={(e) => cambiarCaptura(campo, e.target.value)} />
                   </label>
                 ))}
               </div>
             </div>
           )}
          <div style={{ marginTop: 12 }}></div>
          <DSSelect classNamePrefix="shipping-select" isMulti options={operadoresEditables} value={operadoresEditables.filter((i) => registroActual?.operadores?.includes(i.value))} onChange={(e) => setRegistroActual({ ...registroActual, operadores: e.map((i) => i.value) })} placeholder={t("select_operator")} />
          <TextAreaStyle value={registroActual?.notas} onChange={(e) => setRegistroActual({ ...registroActual, notas: e.target.value })} placeholder={t("notes")} rows={3} style={{ marginTop: 10, minHeight: 90, width: "85%", }} />
           <div className="records-edit-grid">
             <CaptureDateTime label={t('start_time')} value={registroActual?.horaInicio||''} onChange={e=>cambiarFechaRegistro('horaInicio',e.target.value)}/>
             <CaptureDateTime label={t('end_time')} value={registroActual?.horaFin||''} onChange={e=>cambiarFechaRegistro('horaFin',e.target.value)}/>
             <label>{t("duration_min")}
               <DSInput type="number" min="0" step="0.01"
                 value={registroActual?.duracion ?? ""}
                 onChange={(e) => cambiarMinutosRegistro("duracion", e.target.value)} />
             </label>
             <label>{t("pausas")}
               <DSInput type="number" min="0" step="0.01"
                 value={registroActual?.pausa_total ?? ""}
                 onChange={(e) => cambiarMinutosRegistro("pausa_total", e.target.value)} />
             </label>
           </div>
          <div style={{ display: "flex", gap: "10px", marginTop: "12px" }}>
             <BtnPrimary intent="confirm" type="button" onClick={guardarRegistro} disabled={saving}>{t("save")}</BtnPrimary>
            <BtnSecondary intent="danger" type="button" onClick={() => setModalAbierto(false)}>{t("cancel")}</BtnSecondary>
          </div>
        </Modal>  

        {registroAEliminar && registroAEliminar.id && (
          <Modal
            isOpen={true}
            onRequestClose={() => setRegistroAEliminar(null)}
            className="modal"
            overlayClassName="modal-overlay"
          >
            <h2>{uiTitle(t("confirm_delete_title"))}</h2>
            <p>{t("confirm_delete_text")}</p>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "1rem" }}>
              <BtnSecondary intent="danger"
                onClick={() => setRegistroAEliminar(null)}
              >
                {t("cancel")}
              </BtnSecondary>

              <BtnDanger intent="confirm"
                onClick={async () => {
                  try {
                    const { error } = await supabase
                      .from("actividades_realizadas")
                      .delete()
                      .eq("id", registroAEliminar.id);

                    if (error) throw error;

                    setRegistros((prev) =>
                      prev.filter((r) => r.id !== registroAEliminar.id)
                    );
                    toast.success(t("delete_success"));
                  } catch (error) {
                    toast.error(t("delete_error"));
                  } finally {
                    setRegistroAEliminar(null);
                  }
                }}
              >
                {t("confirm")}
              </BtnDanger>
            </div>
          </Modal>
        )}
        <ToastContainer
          position="top-center"
          autoClose={1500}
          style={{ zIndex: 9999, top: "80px" }}
        />
      </div>
    </div>
  );
}
