// Component-owned cache: never shared across logins or persisted to storage.
// Version changes invalidate references immediately; a missing version disables caching.
export async function productionReferences(cache,scope,revision,needsRecipes,loadMain,loadRecipes,now=Date.now()){
 const key=revision==null?null:String(revision);
 const previous=cache.current;
 const valid=key!==null&&previous?.scope===scope&&previous?.key===key&&now-previous.checkedAt<300000;
 const [main,recipes]=await Promise.all([
  valid?Promise.resolve(previous.main):loadMain(),
  needsRecipes?(valid&&previous.recipes!==undefined?Promise.resolve(previous.recipes):loadRecipes()):Promise.resolve(valid?previous.recipes:undefined)
 ]);
 cache.current=key===null?null:{scope,key,checkedAt:valid?previous.checkedAt:now,main,recipes};
 return {...main,boms:needsRecipes?(recipes||[]):[]};
}
