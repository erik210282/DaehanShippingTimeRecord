export const departmentKeys = ['shipping', 'production', 'quality', 'receiving', 'inventory'];
export function visibleDepartments(memberships, admin = false) {
  return departmentKeys.filter(key => admin || memberships.some(item => item.department === key && item.active !== false));
}

// Catalogs and Settings are assignable modules, separate from operational departments.
export const accessKeys=[...departmentKeys,'catalogs','settings'];
export function moduleAllowed(memberships=[],admin=false,module,manage=false){
 return admin||memberships.some(m=>m.active!==false&&m.department===module&&(!manage||['lider','supervisor'].includes(m.role)));
}

// Feature switch: retain Communications for future reactivation.
export const COMMUNICATIONS_ENABLED=false;
export function isSupervisor(memberships=[],admin=false,department){return admin||memberships.some(m=>m.active!==false&&m.role==='supervisor'&&(!department||m.department===department));}
export function canOpenCatalogs(memberships=[],admin=false){return moduleAllowed(memberships,admin,'catalogs')||isSupervisor(memberships,admin,'production');}
