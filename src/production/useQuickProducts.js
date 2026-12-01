import {useEffect,useState} from 'react';
import {supabase} from '../supabase/client';
export function useQuickProducts(station,version=0){
 const [state,setState]=useState({products:[],loading:false,error:''});
 useEffect(()=>{let live=true;setState({products:[],loading:!!station,error:''});if(station){supabase.rpc('production_quick_context',{p_station:station}).then(({data,error})=>{if(live)setState({products:data?.products||[],loading:false,error:error?.message||''});}).catch(error=>{if(live)setState({products:[],loading:false,error:error.message});});}return()=>{live=false;};},[station,version]);
 return state;
}
