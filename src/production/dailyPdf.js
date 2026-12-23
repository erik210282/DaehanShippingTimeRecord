import logo from '../assets/Daehan.png';
import {dailyPrintCss,dailySheet} from './dailyPrint.mjs';

const WIDTH=1122, HEIGHT=794, MAX_SINGLE_PAGE=980;
const paginationCss=`
.daily-sheet{height:auto;min-height:794px}
.daily-right-notes{height:auto;min-height:110px}
.daily-compact .daily-head{height:60px}
.daily-compact .daily-products{height:auto;min-height:0}
.daily-compact .daily-products td,.daily-compact .daily-products th{padding:3px}
.daily-compact .daily-right-notes{min-height:0}
.daily-compact .daily-right-notes p{padding:4px 8px}
.daily-compact .daily-bottom{margin-top:4px}
.daily-compact .daily-working{height:auto}
.daily-compact .daily-legend{min-height:0}
.daily-flow{height:auto;min-height:794px}
.daily-flow .daily-head{height:64px}
.daily-flow .flow-identity{font-size:13px;font-weight:bold;border-bottom:1px solid #000;padding:5px 0;margin-bottom:7px}
.daily-flow .flow-section{font-size:13px;font-weight:bold;margin:8px 0 4px}
.daily-flow table:not(.approval){height:auto!important;margin-bottom:3px;font-size:12px;text-align:left}
.daily-flow .flow-text{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.35;margin:4px 0}
.daily-flow .flow-footer{font-size:9px;margin-top:8px;color:#333}
`;

function measuredHeight(sheet){
 const top=sheet.getBoundingClientRect().top;
 const bottom=Math.max(0,...Array.from(sheet.querySelectorAll('td,th,p,.daily-legend,.daily-right-notes,.daily-footer,.flow-section,.flow-identity,.flow-text,.flow-footer'),el=>el.getBoundingClientRect().bottom-top));
 return Math.max(HEIGHT,Math.ceil(Math.max(sheet.scrollHeight,bottom+24)));
}

function fitShortLabels(sheet){
 for(const node of sheet.querySelectorAll('.daily-product-name,.daily-operators')){
  const oneLine=node.classList.contains('daily-operators');
  const win=node.ownerDocument.defaultView;
  let size=parseFloat(win.getComputedStyle(node).fontSize)||11;
  const tooLong=()=>oneLine?node.scrollWidth>node.clientWidth+1:node.scrollHeight>parseFloat(win.getComputedStyle(node).lineHeight)*2+1;
  while(size>8&&tooLong()){size-=0.5;node.style.fontSize=size+'px';}
  // Never omit a name: exceptional text longer than the available space wraps instead.
  if(oneLine&&tooLong()){node.style.whiteSpace='normal';node.style.overflowWrap='anywhere';}
 }
}

function compact(sheet,model){
 sheet.classList.add('daily-compact');
 // Keep a handful of writable blank rows, but reclaim unused space on large reports.
 const productRows=Array.from(sheet.querySelectorAll('.daily-products tbody tr'));
 productRows.slice(Math.max(model.rows.length,4)).forEach(row=>row.remove());
 const downtimeRows=Array.from(sheet.querySelectorAll('.daily-downtime tr')).slice(1);
 const used=Math.min(model.events.length,downtimeRows.length);
 downtimeRows.slice(Math.max(used,2)).forEach(row=>row.remove());
}

// When even the compact form will not fit, use readable continuation pages.
// Copy real table rows with their headers and wrap long individual notes across pages.
// No report field is discarded; the fallback intentionally avoids shrinking the text.
function continuationPages(original,model){
 const doc=original.ownerDocument,pages=[];
 const originalHeader=original.querySelector('.daily-head');
 const originalFooter=original.querySelector('.daily-footer')?.textContent||'';
 const meta=original.querySelector('.daily-meta');
 let page,body,footer;
 const identity=[model.first.station_code,model.station?.name,model.first.production_date,model.shift].filter(Boolean).join(' · ');
 function newPage(){
  page=doc.createElement('section');page.className='daily-sheet daily-flow';
  const head=originalHeader.cloneNode(true);
  if(pages.length)head.querySelector('h1').textContent='Daily Production Report — Continuation';
  page.appendChild(head);
  const title=doc.createElement('div');title.className='flow-identity';title.textContent=identity;page.appendChild(title);
  body=doc.createElement('div');page.appendChild(body);
  footer=doc.createElement('div');footer.className='flow-footer';footer.textContent=originalFooter;page.appendChild(footer);
  doc.body.appendChild(page);pages.push(page);
 }
 const fits=()=>measuredHeight(page)<=HEIGHT+1;
 function section(title){
  const node=doc.createElement('div');node.className='flow-section';node.textContent=title;body.appendChild(node);return node;
 }
 function addText(title,value){
  let remaining=Array.from(value||'');
  if(!remaining.length)return;
  while(remaining.length){
   let heading=section(title),p=doc.createElement('p');p.className='flow-text';body.appendChild(p);
   p.textContent=remaining.join('');
   if(fits())return;
   p.textContent=remaining[0];
   if(!fits()){
    heading.remove();p.remove();newPage();
    heading=section(title);p=doc.createElement('p');p.className='flow-text';body.appendChild(p);
   }
   // Find the longest Unicode-safe prefix that fits on this page.
   let lo=1,hi=remaining.length,best=0;
   while(lo<=hi){const mid=Math.floor((lo+hi)/2);p.textContent=remaining.slice(0,mid).join('');if(fits()){best=mid;lo=mid+1;}else hi=mid-1;}
   if(!best)throw Error('dt_pdf_error');
   p.textContent=remaining.slice(0,best).join('');remaining=remaining.slice(best);
   if(remaining.length)newPage();
  }
 }
 function addTable(title,table){
  if(!table)return;
  const rows=Array.from(table.rows),header=rows[0]&&Array.from(rows[0].cells).every(cell=>cell.tagName==='TH')?rows.shift():null;
  const names=header?Array.from(header.cells,cell=>cell.textContent.trim()):[];
  let current,heading,tbody,count=0;
  function startTable(){
   heading=section(title);
   current=table.cloneNode(false);current.removeAttribute('style');current.className='';
   for(const col of Array.from(table.children).filter(n=>n.tagName==='COLGROUP'))current.appendChild(col.cloneNode(true));
   if(header){const thead=doc.createElement('thead');thead.appendChild(header.cloneNode(true));current.appendChild(thead);}
   tbody=doc.createElement('tbody');current.appendChild(tbody);body.appendChild(current);count=0;
  }
  function discardEmpty(){if(count===0&&current){heading.remove();current.remove();}}
  for(const row of rows){
   if(!current)startTable();
   let copy=row.cloneNode(true);tbody.appendChild(copy);
   if(fits()){count++;continue;}
   copy.remove();discardEmpty();
   if(body.children.length)newPage();startTable();copy=row.cloneNode(true);tbody.appendChild(copy);
   if(fits()){count++;continue;}
   // Very long single cell: print the complete row as labeled text, not a clipped image.
   copy.remove();discardEmpty();
   const value=Array.from(row.cells,(cell,index)=>{const content=cell.textContent.trim();return content?(names[index]?names[index]+': ':'')+content:'';}).filter(Boolean).join('\n');
   addText(title,value);current=null;count=0;
  }
  discardEmpty();
 }
 newPage();
 addTable('Report details',meta);
 addTable('[1] Results of production',original.querySelector('.daily-products'));
 const legend=original.querySelector('.daily-legend');
 for(const column of legend?.children||[])addText('Downtime codes',column.innerText||column.textContent);
 const bottom=original.querySelector('.daily-bottom');
 addTable('[2] Working time',bottom?.children[0]?.querySelector('table'));
 addTable('[3] Downtime analysis (time in minutes)',original.querySelector('.daily-downtime'));
 addTable('[4] Working time',original.querySelector('.daily-shift-time'));
 addTable('Raw Material Lot Number',original.querySelector('.daily-lots'));
 const notes=original.querySelector('.daily-right-notes');
 addText('Downtime description',notes?.querySelector('.daily-formula')?.textContent);
 for(const note of notes?.querySelectorAll('p')||[])addText('Downtime description',note.textContent);
 for(const note of original.querySelectorAll('.daily-report-notes p'))addText('Notes',note.textContent);
 original.remove();
 return pages;
}

export async function createDailyPdf(model,people,{save=true}={}){
 if(!people.facilitator?.trim()||!people.supervisor?.trim())throw Error('pp_print_people_required');
 const [{default:html2canvas},{jsPDF}]=await Promise.all([import('html2canvas'),import('jspdf')]);
 const pdf=new jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
 const models=[model,...(model.additionalModels||[])];
 let pageCount=0;
 pdf.setProperties({title:'Daily Production Report - '+model.first.station_code,subject:model.first.production_date,creator:'DAEHAN APP'});
 for(const current of models){
  const frame=document.createElement('iframe');frame.title='Daily Production PDF';frame.setAttribute('aria-hidden','true');
  Object.assign(frame.style,{position:'fixed',left:'-15000px',top:'0',width:WIDTH+'px',height:'1000px',border:'0'});
  document.body.appendChild(frame);
  try{
   const doc=frame.contentDocument;doc.open();doc.write('<!doctype html><html lang="en"><meta charset="utf-8"><style>'+dailyPrintCss+paginationCss+'</style><body>'+dailySheet(current,people,logo)+'</body></html>');doc.close();
   await doc.fonts.ready;
   const sheet=doc.querySelector('.daily-sheet');await Promise.all([...sheet.querySelectorAll('img')].map(img=>img.decode()));fitShortLabels(sheet);
   // Prefer the established one-page form. Compact only when the normal form is oversized.
   if(measuredHeight(sheet)>MAX_SINGLE_PAGE)compact(sheet,current);
   const pages=measuredHeight(sheet)<=MAX_SINGLE_PAGE?[sheet]:continuationPages(sheet,current);
   for(const printable of pages){
    await Promise.all([...printable.querySelectorAll('img')].map(img=>img.decode()));
    const height=measuredHeight(printable);printable.style.height=height+'px';
    // Render one bounded page at a time so a large report cannot exceed canvas limits.
    const canvas=await html2canvas(printable,{scale:3,backgroundColor:'#fff',logging:false,windowWidth:WIDTH,windowHeight:height,width:WIDTH,height});
    const width=Math.min(297,210*canvas.width/canvas.height),pageHeight=width*canvas.height/canvas.width;
    if(pageCount++)pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg',.98),'JPEG',(297-width)/2,(210-pageHeight)/2,width,pageHeight,undefined,'FAST');
    printable.remove();
   }
  }finally{frame.remove();}
 }
 const name=('Daily_Production_'+model.first.station_code+'_'+model.first.production_date+'.pdf').replace(/[^a-zA-Z0-9_.-]/g,'_');
 if(save)pdf.save(name);
 return {pdf,name,pages:pageCount};
}
