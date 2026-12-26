import {Zip} from './zip.mjs';
export const VERSION='0.2.2';
const MAX_SLOTS=64;
const PROJECT='Metadata/project_settings.config', MODEL='Metadata/model_settings.config', ROOT='3D/3dmodel.model';
const MIX=['filament_is_mixed','filament_mixed_components','filament_mixed_gradient','filament_mixed_gradient_curve','filament_mixed_gradient_per_part','filament_mixed_gradient_range','filament_mixed_sublayer_ratios'];
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const copy=v=>structuredClone(v);
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const unesc=s=>String(s).replace(/&(?:amp|quot|apos|lt|gt);/g,x=>({'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>'})[x]);
const attrs=tag=>Object.fromEntries([...tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m=>[m[1],unesc(m[2]??m[3])]));
const xmlSafe=(s,path)=>{assert(!/<!DOCTYPE|<!ENTITY/i.test(s),path+': external XML definitions unsupported');return s;};
const blocks=(xml,tag)=>[...xml.matchAll(new RegExp('<'+tag+'\\b[^>]*>[\\s\\S]*?<\\/'+tag+'\\s*>','g'))].map(m=>m[0]);
const tags=(xml,tag)=>[...xml.matchAll(new RegExp('<'+tag+'\\b[^>]*\\/?>','g'))].map(m=>m[0]);
const op=s=>s.slice(0,s.indexOf('>')+1);
function setAttr(tag,key,value){
  const re=new RegExp('(\\s'+key+'\\s*=\\s*)(?:"[^"]*"|\'[^\']*\')');
  return re.test(tag)?tag.replace(re,(_,a)=>a+'"'+esc(value)+'"'):tag.replace(/\s*\/?>$/,end=>' '+key+'="'+esc(value)+'"'+end);
}
function replaceOpening(block,newTag){return newTag+block.slice(op(block).length);}
function meta(container,key){
  for(const tag of tags(container,'metadata')){const a=attrs(tag);if(a.key===key)return a.value;}
  return undefined;
}
function setMeta(container,key,value,insert=true){
  let found=false;
  const out=container.replace(/<metadata\b[^>]*\/\s*>/g,tag=>{
    if(attrs(tag).key!==key)return tag;
    assert(!found,'Duplicate metadata '+key);found=true;
    return setAttr(tag,'value',value);
  });
  return found||!insert?out:op(out)+'\n    <metadata key="'+esc(key)+'" value="'+esc(value)+'"/>'+out.slice(op(out).length);
}
function sourceProject(cfg){
  assert(cfg&&typeof cfg==='object'&&Array.isArray(cfg.filament_colour)&&cfg.filament_colour.length>0,'No supported slicer filament configuration.');
  const n=cfg.filament_colour.length;assert(n<=MAX_SLOTS,'More than '+MAX_SLOTS+' filament slots unsupported.');
  assert(Array.isArray(cfg.filament_type)&&cfg.filament_type.length===n,'Invalid filament types.');
  const flags=cfg.filament_is_mixed??Array(n).fill('0');
  assert(flags.length===n&&flags.every(x=>['0','1'].includes(String(x))),'Invalid mixed filament flags.');
  const physical=[],mixed=[];
  for(let i=0;i<n;i++){
    const item={id:i+1,colour:cfg.filament_colour[i],type:cfg.filament_type[i],name:cfg.filament_settings_id?.[i]??''};
    assert(/^#[0-9A-Fa-f]{6}$/.test(item.colour),'Unsupported filament colour in slot '+item.id);
    if(String(flags[i])==='1'){
      assert(MIX.every(k=>Array.isArray(cfg[k])&&cfg[k].length===n),'Incomplete mixed filament arrays.');
      const raw=cfg.filament_mixed_components[i];assert(/^\d+(,\d+)+$/.test(raw),'Unsupported mix components in slot '+item.id);
      item.components=raw.split(',').map(Number);item.gradient=cfg.filament_mixed_gradient[i];item.range=cfg.filament_mixed_gradient_range[i];item.perPart=cfg.filament_mixed_gradient_per_part[i];mixed.push(item);
    }else physical.push(item);
  }
  assert(physical.length>0,'No physical filaments.');
  for(const mix of mixed)assert(mix.components.every(i=>physical.some(p=>p.id===i)),'Nested, missing or non-physical mix component in slot '+mix.id);
  for(const k of Object.keys(cfg))if(k.startsWith('filament_mixed_')&&!MIX.includes(k)&&mixed.length)throw Error('Unsupported mixed filament field: '+k);
  return {printer:cfg.printer_model??'Unknown',version:cfg.version??'',n,physical,mixed,layer:cfg.layer_height};
}
export async function inspect(data){
  const zip=new Zip(data);assert(zip.has(PROJECT)&&zip.has(MODEL)&&zip.has(ROOT),'Not an editable Bambu/Orca-family 3MF project.');
  return sourceProject(JSON.parse(await zip.text(PROJECT)));
}
export async function profileFrom3mf(data){
  const zip=new Zip(data),config=JSON.parse(await zip.text(PROJECT)),presets=[];
  for(const name of zip.names().filter(x=>/^Metadata\/filament_settings_\d+\.config$/.test(x)))presets.push(JSON.parse(await zip.text(name)));
  return {config,presets};
}
export function autoMap(source,target){
  const used=new Set(), result={};
  // Mixed sublayer appearance can depend on physical tool order. Compact source
  // physical slots in their original relative order, before destination mixes.
  if(source.mixed.length){
    for(let i=0;i<Math.min(source.physical.length,target.physical.length);i++)result[source.physical[i].id]=target.physical[i].id;
    return result;
  }
  // Preserve known loaded colours where possible; other colours use a free tool.
  for(const p of source.physical){
    const matches=target.physical.filter(t=>t.colour.toUpperCase()===p.colour.toUpperCase()&&t.type===p.type&&!used.has(t.id));
    if(matches.length===1){result[p.id]=matches[0].id;used.add(matches[0].id);}
  }
  for(const p of source.physical){
    if(result[p.id])continue;
    const free=target.physical.find(t=>t.id===p.id&&!used.has(t.id))??target.physical.find(t=>!used.has(t.id));
    if(free){result[p.id]=free.id;used.add(free.id);}
  }
  return result;
}
function targetProject(profile){
  const t=sourceProject(profile.config);
  assert(t.printer==='Sovol M1D','This release supports native Sovol M1D destination profiles only.');
  assert(t.physical.length===7&&t.physical.every((p,i)=>p.id===i+1),'Destination must have seven physical slots before virtual mixes.');
  assert(profile.config.nozzle_diameter?.length===7&&profile.config.extruder_printable_area?.length===7,'Unexpected M1D machine schema.');
  assert(profile.config.filament_map?.length===t.n&&profile.config.filament_map.slice(0,7).every((x,i)=>Number(x)===i+1),'Destination physical filament-to-tool mapping must be 1–7.');
  return t;
}
export function inspectProfile(profile){return targetProject(profile);}
const material=s=>String(s??'').trim().toUpperCase();
const presetKey=s=>String(s??'').split(/\s+@/)[0].trim().toLowerCase().replace(/\s+/g,' ');
function sameNozzle(a,b){return a.nozzle_diameter?.join(',')===b.nozzle_diameter?.join(',');}
function catalog(profile){
  const available=[profile,...(profile.catalog??[])].filter(p=>p?.config&&sameNozzle(profile.config,p.config));
  return available.flatMap(p=>{
    const t=targetProject(p);return t.physical.map(item=>({profile:p,item}));
  });
}
function pickPreset(p,entries,preferredTool){
  const sameType=entries.filter(e=>material(e.item.type)===material(p.type));
  const exact=sameType.filter(e=>presetKey(e.item.name)===presetKey(p.name)&&presetKey(p.name)!=='');
  const generic=sameType.filter(e=>presetKey(e.item.name)===presetKey('Generic '+p.type));
  const select=matches=>matches.find(x=>x.item.id===preferredTool&&x.profile===entries[0]?.profile)??matches[0];
  const e=select(exact)??select(generic);
  if(!e)return null;
  return {...e,kind:exact.includes(e)?'Exact preset':'Generic fallback'};
}
export function presetPlan(source,profile,toolMap){
  const entries=catalog(profile),effectiveMap=source.mixed.length?autoMap(source,targetProject(profile)):toolMap;
  return source.physical.map(p=>{
    const x=pickPreset(p,entries,Number(effectiveMap[p.id]));
    return {source:p.id,tool:effectiveMap[p.id]??null,colour:p.colour,type:p.type,sourcePreset:p.name,preset:x?.item.name??null,kind:x?.kind??'Unavailable'};
  });
}
export function configure(src,profile,schema,map){
  const s=sourceProject(src),t=targetProject(profile),d=copy(profile.config),n=t.n,P=t.physical.length,m=s.mixed.length,outN=P+m;
  assert(outN<=MAX_SLOTS,'Destination would contain '+outN+' slots; this release supports up to '+MAX_SLOTS+'.');
  const oldIds=[],variantRows=[],mapping={},used=new Set(),presets=[],warnings=[],entries=catalog(profile),presetMatches=[];
  const slots=t.physical.map(item=>({profile,item}));
  assert(s.physical.length<=P,'Source has '+s.physical.length+' physical filaments; M1D supports seven.');
  // Enforce this at export, not just in the browser controls.
  const physicalMap=m?autoMap(s,t):map;
  for(const p of s.physical){
    const k=Number(physicalMap[p.id]),target=t.physical.find(x=>x.id===k);
    assert(target,'Choose a destination for source filament '+p.id);
    assert(!used.has(k),'Source physical filaments must map to different destination tools.');
    const selected=pickPreset(p,entries,k);
    assert(selected,'No verified native preset for '+p.type+' (source slot '+p.id+'). Import an M1D destination project containing Generic '+p.type+' or a matching branded preset.');
    slots[k-1]=selected;
    presetMatches.push({source:p.id,tool:k,colour:p.colour,type:p.type,sourcePreset:p.name,preset:selected.item.name,kind:selected.kind});
    used.add(k);mapping[p.id]=k;
  }
  if(m){
    assert(String(d.enable_mixed_color_sublayer)==='1','Destination mixed colour sublayers are disabled.');
    assert(String(d.enable_m1d_thin_mixed_sublayers)==='1'&&d.min_layer_height?.every(x=>Number(x)<=0.01),'Destination lacks the tested 0.01 mm M1D thin-sublayer configuration.');
  }
  const mixProfiles=[profile,...(profile.catalog??[])].filter(p=>p?.config&&sameNozzle(profile.config,p.config));
  for(let i=0;i<m;i++){
    const mix=s.mixed[i],comps=mix.components.map(k=>mapping[k]);
    const candidates=mixProfiles.flatMap(p=>targetProject(p).mixed.map(item=>({profile:p,item}))).filter(e=>material(e.item.type)===material(mix.type));
    const old=candidates.find(e=>e.item.components.join(',')===comps.join(','))??candidates[0];
    assert(old,'No verified native virtual filament material template for source slot '+mix.id);
    slots.push(old);mapping[mix.id]=P+i+1;
  }
  // Preserve destination tool-indexed flushing data; virtual rows use a native exemplar.
  for(let i=1;i<=P;i++)oldIds.push(i);
  for(let i=P;i<outN;i++)oldIds.push(slots[i].profile===profile?slots[i].item.id:null);
  const known=new Set([...schema.slot,...schema.variant,'flush_volumes_matrix','flush_volumes_vector','different_settings_to_system','inherits_group']);
  if(outN!==n)for(const [key,val] of Object.entries(d)){
    if(!known.has(key)&&Array.isArray(val)&&key.startsWith('filament_')&&val.length>1)throw Error('Cannot safely resize unknown destination array: '+key);
  }
  for(let i=0;i<outN;i++){
    const e=slots[i],o=e.profile.config,self=o.filament_self_index;
    assert(Array.isArray(self)&&self.every(x=>Number(x)>=1&&Number(x)<=o.filament_colour.length),'Unsupported destination filament variant indices.');
    const rows=self.map((k,j)=>Number(k)===e.item.id?j:-1).filter(j=>j>=0);
    assert(rows.length,'Missing destination variant for filament '+e.item.id);
    for(const row of rows)variantRows.push({cfg:o,row,id:i+1});
  }
  for(const key of schema.slot){
    assert(Array.isArray(d[key])&&d[key].length===n,'Destination slot-array schema mismatch: '+key);
    d[key]=slots.map(e=>{
      const o=e.profile.config;assert(Array.isArray(o[key])&&o[key].length===o.filament_colour.length,'Preset slot-array schema mismatch: '+key);return o[key][e.item.id-1];
    });
  }
  for(const key of schema.variant){
    assert(Array.isArray(d[key])&&d[key].length===profile.config.filament_self_index.length,'Destination variant-array schema mismatch: '+key);
    d[key]=variantRows.map(({cfg,row,id})=>{
      assert(Array.isArray(cfg[key])&&cfg[key].length===cfg.filament_self_index.length,'Preset variant-array schema mismatch: '+key);
      return key==='filament_self_index'?String(id):cfg[key][row];
    });
  }
  for(const key of ['different_settings_to_system','inherits_group']){
    const old=d[key];assert(Array.isArray(old)&&old.length===n+2,'Destination grouped settings schema mismatch: '+key);
    d[key]=[old[0],...slots.map(e=>{
      const o=e.profile.config;assert(Array.isArray(o[key])&&o[key].length===o.filament_colour.length+2,'Preset grouped schema mismatch: '+key);return o[key][e.item.id];
    }),old[n+1]];
  }
  const matrix=d.flush_volumes_matrix,vector=d.flush_volumes_vector;
  assert(Array.isArray(matrix)&&matrix.length%(n*n)===0&&matrix.length>0,'Invalid flush matrix.');
  assert(Array.isArray(vector)&&vector.length===2*n,'Invalid flush vector.');
  d.flush_volumes_matrix=[];
  for(let block=0;block<matrix.length/(n*n);block++)for(let i=0;i<outN;i++)for(let j=0;j<outN;j++){
    d.flush_volumes_matrix.push(i===j?'0':oldIds[i]===null||oldIds[j]===null||oldIds[i]===oldIds[j]?'280':matrix[block*n*n+(oldIds[i]-1)*n+oldIds[j]-1]);
  }
  d.flush_volumes_vector=oldIds.flatMap(id=>id===null?['140','140']:vector.slice(2*(id-1),2*id));
  d.filament_map=Array.from({length:outN},(_,i)=>String(i<P?i+1:1));
  d.filament_nozzle_map=Array(outN).fill('0');d.filament_volume_map=Array(outN).fill('0');
  for(let i=0;i<outN;i++){
    const e=slots[i],oldName=e.item.name,native=e.profile.presets?.find(p=>p.name===oldName||p.filament_settings_id?.[0]===oldName);
    if(i<P){
      if(native)presets.push(copy(native));
      const p=s.physical.find(p=>mapping[p.id]===i+1);
      if(p){
        d.filament_colour[i]=p.colour;d.filament_multi_colour[i]=src.filament_multi_colour?.[p.id-1]??p.colour;
        if(src.filament_colour_type?.[p.id-1]!==undefined)d.filament_colour_type[i]=src.filament_colour_type[p.id-1];
      }
      continue;
    }
    const mix=s.mixed[i-P],a=mix.id-1,comps=mix.components.map(k=>mapping[k]);
    for(const k of MIX)d[k][i]=src[k][a];
    d.filament_mixed_components[i]=comps.join(',');
    d.filament_colour[i]=src.filament_colour[a];d.filament_multi_colour[i]=src.filament_multi_colour?.[a]??src.filament_colour[a];
    const name='Stuff3D virtual mix '+(i-P+1);d.filament_settings_id[i]=name;d.filament_ids[i]='';
    const example=native??e.profile.mixedPreset;
    if(example){
      const preset=copy(example);preset.name=name;preset.filament_settings_id=[name];preset.inherits='';preset.from='project';presets.push(preset);
    }else warnings.push('No separate native preset for virtual slot '+(i+1)+'; embedded project settings will be used.');
  }
  if(s.physical.some(p=>t.physical.find(x=>x.id===mapping[p.id])?.colour.toUpperCase()!==p.colour.toUpperCase()))warnings.push('Source colours differ from the destination template. Match the loaded spools or use supported printer filament mapping at print time. Review flushing volumes.');
  if(m)d.enable_mixed_color_sublayer='1';
  d.post_process=[];
  for(const k of Object.keys(d))if(/print_host|printhost|password|api_key|apikey|serial_number|access_code|device_id|user_id|username|token|webui|certificate/i.test(k))delete d[k];
  return {config:d,presets,mapping,warnings,presetMatches,source:s,target:t};
}
// Slicer paint streams are reverse-ordered hex nibbles. Split headers encode the
// number of split sides (low bits) and special side (high bits); exactly split+1
// child records follow, in serialization order. Leaf states are the colour IDs.
// Source format documented in BambuStudio TriangleSelector.cpp and Model.cpp.
export function decodePaint(code){
  if(code===undefined||code===''||code==='0')return 0;
  const s=code.toUpperCase();
  if(s==='4')return 1;if(s==='8')return 2;
  const extended=/^([0-9A-E])(F*)C$/.exec(s);
  if(extended)return parseInt(extended[1],16)+15*extended[2].length+3;
  return null;
}
export function encodePaint(id){
  assert(Number.isInteger(id)&&id>=0&&id<=MAX_SLOTS,'Invalid paint colour state '+id);
  if(id<3)return (id*4).toString(16).toUpperCase();
  const n=id-3;return (n%15).toString(16).toUpperCase()+'F'.repeat(Math.floor(n/15))+'C';
}
export function inspectPaint(code,sourceCount=MAX_SLOTS,map=null,targetMax=MAX_SLOTS){
  const s=code??'',simple=decodePaint(s);
  if(simple!==null){
    assert(simple<=sourceCount,'Paint references missing source filament '+simple);
    const id=map&&simple?Number(remap(simple,map)):simple;
    assert(!map||id<=targetMax,'Destination painted slot '+id+' exceeds the destination paint range (1–'+targetMax+').');
    return {uniform:simple,painted:simple>0,split:false,leaves:1,maxState:id,changed:id!==simple,code:id!==simple?encodePaint(id):s};
  }
  assert(s.length<=1048576&&/^[0-9A-Fa-f]+$/.test(s),'Invalid or oversized triangle paint code.');
  let pos=s.length-1,pending=1,uniform=null,painted=false,split=false,leaves=0,changed=false,maxState=0;
  const stream=map?[]:null;
  const next=()=>{assert(pos>=0,'Truncated triangle paint tree.');return parseInt(s[pos--],16);};
  while(pending>0){
    const h=next(),division=h&3;
    pending--;
    if(division){
      assert(division===3||(h>>2)<3,'Invalid triangle paint subdivision.');
      pending+=division+1;split=true;if(stream)stream.push(h.toString(16).toUpperCase());continue;
    }
    let state=h>>2;
    if(state===3){
      let x=next(),extra=0;
      while(x===15){extra+=15;assert(extra<=MAX_SLOTS,'Paint colour state exceeds supported source range.');x=next();}
      state=x+extra+3;
    }
    assert(state<=sourceCount,'Paint references missing source filament '+state);
    leaves++;painted||=state>0;
    if(uniform===null)uniform=state;else if(uniform!==state)uniform=-1;
    const id=map&&state?Number(remap(state,map)):state;
    maxState=Math.max(maxState,id);
    if(stream){
      assert(id<=targetMax,'Destination painted slot '+id+' exceeds the destination paint range (1–'+targetMax+').');
      changed||=id!==state;stream.push(...encodePaint(id).split('').reverse());
    }
  }
  assert(pos===-1,'Trailing data in triangle paint tree.');
  return {uniform:uniform>=0?uniform:null,painted,split,leaves,maxState,changed,code:changed&&stream?stream.reverse().join(''):s};
}
const identity=[1,0,0,0,1,0,0,0,1,0,0,0];
function transform(s){if(s===undefined)return identity;const a=s.trim().split(/\s+/).map(Number);assert(a.length===12&&a.every(Number.isFinite),'Invalid 3MF transform');return a;}
function point(m,p){return [m[0]*p[0]+m[3]*p[1]+m[6]*p[2]+m[9],m[1]*p[0]+m[4]*p[1]+m[7]*p[2]+m[10],m[2]*p[0]+m[5]*p[1]+m[8]*p[2]+m[11]];}
function bounds(){return {min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};}
function extend(b,p){for(let i=0;i<3;i++){b.min[i]=Math.min(b.min[i],p[i]);b.max[i]=Math.max(b.max[i],p[i]);}}
function corners(b){const a=[];for(const x of [b.min[0],b.max[0]])for(const y of [b.min[1],b.max[1]])for(const z of [b.min[2],b.max[2]])a.push([x,y,z]);return a;}
function remap(id,map,allowInherit=false){const n=Number(id);if(allowInherit&&n===0)return '0';assert(Number.isInteger(n)&&map[n]!==undefined,'Invalid source filament slot '+id);return String(map[n]);}
function meshInfo(block,sourceCount,paintCache){
  const b=bounds();let vertices=0,triangles=0,uniform=null,painted=0,split=0;
  for(const m of block.matchAll(/<vertex\b[^>]*>/g)){
    const a=attrs(m[0]),p=[Number(a.x),Number(a.y),Number(a.z)];assert(p.every(Number.isFinite),'Invalid mesh vertex');extend(b,p);vertices++;
  }
  for(const m of block.matchAll(/<triangle\b[^>]*>/g)){
    const tag=m[0],a=attrs(tag);triangles++;
    assert(['v1','v2','v3'].every(k=>a[k]!==undefined&&Number.isInteger(Number(a[k]))&&Number(a[k])>=0&&Number(a[k])<vertices),'Invalid triangle vertex index');
    assert(!('pid' in a||'p1' in a||'p2' in a||'p3' in a),'3MF material-resource triangles are unsupported.');
    const key=a.paint_color??'';
    let info=paintCache.get(key);
    if(!info){info=inspectPaint(key,sourceCount);if(paintCache.size<100000)paintCache.set(key,info);}
    if(info.painted)painted++;
    if(info.split)split++;
    const colour=info.uniform??-1;
    if(uniform===null)uniform=colour;else if(uniform!==colour)uniform=-1;
  }
  assert(vertices&&triangles,'Empty mesh');
  return {b,vertices,triangles,uniform:uniform>0?uniform:null,painted,split};
}
function printableBounds(d){
  let minX=-Infinity,minY=-Infinity,maxX=Infinity,maxY=Infinity;
  const areas=[d.printable_area.join(','),...d.extruder_printable_area];
  for(const str of areas){
    const pairs=str.split(',').map(x=>x.split('x').map(Number));
    assert(pairs.length===4&&pairs.every(p=>p.length===2&&p.every(Number.isFinite)),'Only rectangular destination bed bounds are supported.');
    const xs=[...new Set(pairs.map(p=>p[0]))],ys=[...new Set(pairs.map(p=>p[1]))];
    assert(xs.length===2&&ys.length===2&&new Set(pairs.map(p=>p.join(','))).size===4,'Non-rectangular bed unsupported.');
    minX=Math.max(minX,Math.min(...xs));minY=Math.max(minY,Math.min(...ys));maxX=Math.min(maxX,Math.max(...xs));maxY=Math.min(maxY,Math.max(...ys));
  }
  const maxZ=Math.min(Number(d.printable_height),...d.extruder_printable_height.map(Number));
  assert(maxX>minX&&maxY>minY&&maxZ>0,'Invalid destination printable overlap');
  return {min:[minX,minY,0],max:[maxX,maxY,maxZ]};
}
export async function convert(data,profile,schema,selection,options={},progress=()=>{}){
  const zip=new Zip(data),projectText=await zip.text(PROJECT),src=JSON.parse(projectText),source=sourceProject(src),optimiseOnly=options.mode==='optimise';
  const identitySlots=Object.fromEntries(Array.from({length:source.n},(_,i)=>[i+1,i+1]));
  const result=optimiseOnly?{config:src,mapping:identitySlots,warnings:[],presets:[],presetMatches:[]}:configure(src,profile,schema,selection),{config,mapping,warnings}=result;
  const paintCache=new Map(),remappedPaint=new Map();
  let maxDestinationPaint=0;
  const optimise=options.optimise!==false;
  for(const path of zip.names()){
    if(!optimiseOnly&&/(?:custom_gcode|layer_config_ranges|layer_height_profile)/i.test(path))throw Error('Project contains per-layer settings/custom commands. The converter will not silently discard or transplant them: '+path);
  }
  progress('Inspecting model and paint data…');
  const root=xmlSafe(await zip.text(ROOT),ROOT);
  assert(attrs(tags(root,'model')[0]).unit==='millimeter','Only millimetre models are supported.');
  let model=xmlSafe(await zip.text(MODEL),MODEL);
  const plateCount=blocks(model,'plate').length;assert(optimiseOnly?plateCount>0:plateCount===1,'Conversion supports one build plate. Use optimisation-only for multiple plates.');
  const objects=new Map(),docs=new Map(),meshes=new Map();
  for(const path of zip.names().filter(n=>n.startsWith('3D/')&&n.endsWith('.model'))){
    const xml=path===ROOT?root:xmlSafe(await zip.text(path),path);docs.set(path,xml);
    for(const block of blocks(xml,'object')){
      const id=attrs(op(block)).id;assert(id!==undefined,'Model object has no ID');
      const key=path+'#'+id;assert(!objects.has(key),'Duplicate mesh object ID '+key);
      const components=tags(block,'component').map(tag=>attrs(tag));
      if(/<mesh\b/.test(block)){
        const info=meshInfo(block,source.n,paintCache);meshes.set(key,{...info,block,path,id,strip:false});
        objects.set(key,{mesh:key});
      }else{
        assert(components.length,'Unsupported empty/component object '+key);
        objects.set(key,{components:components.map(c=>({key:(c['p:path']??path).replace(/^\//,'')+'#'+c.objectid,id:c.objectid,m:transform(c.transform)}))});
      }
    }
  }
  const stat={parts:0,optimised:0,redundant:0,reassigned:0,triangles:0,vertices:0,paintedTrianglesRemoved:0,paintedTrianglesRemapped:0,subdividedTriangles:0,subdividedTrianglesRemapped:0};
  for(const mesh of meshes.values()){stat.vertices+=mesh.vertices;stat.triangles+=mesh.triangles;stat.subdividedTriangles+=mesh.split;}
  const processed=new Set();
  model=model.replace(/<object\b[^>]*>[\s\S]*?<\/object>/g,block=>{
    const id=attrs(op(block)).id,obj=objects.get(ROOT+'#'+id);assert(obj,'Model settings refer to missing root object '+id);
    const parts=blocks(block,'part');assert(parts.length,'Object has no parts: '+id);
    const prefix=block.slice(0,block.indexOf(parts[0])),base=meta(prefix,'extruder')??'1';
    let newPrefix=optimiseOnly?prefix:setMeta(prefix,'extruder',remap(base,mapping),true);
    let updated=block.slice(prefix.length).replace(/<part\b[^>]*>[\s\S]*?<\/part>/g,part=>{
      const at=attrs(op(part)),ref=obj.mesh?{key:obj.mesh}:obj.components.find(c=>c.id===at.id);
      assert(ref&&meshes.has(ref.key),'Cannot match part '+at.id+' to a direct mesh; nested or unusual components not yet supported.');
      assert(!obj.components||obj.components.filter(c=>c.id===at.id).length===1,'Ambiguous component ID '+at.id);
      const mesh=meshes.get(ref.key),original=meta(part,'extruder'),effective=original&&original!=='0'?original:base;
      const uniform=mesh.uniform;
      let value=optimiseOnly||original===undefined?undefined:remap(original,mapping,true);
      if(optimise&&uniform!==null&&(at.subtype===undefined||at.subtype==='normal_part')){
        value=remap(uniform,mapping);mesh.strip=true;stat.optimised++;
        if(Number(effective)===uniform)stat.redundant++;else stat.reassigned++;
      }else if(mesh.uniform!==null)mesh.keep=true;
      stat.parts++;processed.add(ref.key);
      if(value!==undefined)part=setMeta(part,'extruder',value);
      return part;
    });
    return newPrefix+updated;
  });
  assert(stat.parts>0,'No model parts inspected');
  // Shared geometry cannot have painting stripped if another reference needs it.
  for(const [key,m] of meshes){assert(processed.has(key),'Unmapped mesh '+key);assert(!(m.strip&&m.keep),'Shared mesh has conflicting paint requirements.');}
  for(const [path,xml] of docs){
    const revised=xml.replace(/<object\b[^>]*>[\s\S]*?<\/object>/g,block=>{
      const mesh=meshes.get(path+'#'+attrs(op(block)).id);if(!mesh)return block;
      if(mesh.strip){stat.paintedTrianglesRemoved+=mesh.painted;return block.replace(/\s+paint_color\s*=\s*(?:"[^"]*"|'[^']*')/g,'');}
      if(optimiseOnly)return block;
      return block.replace(/<triangle\b[^>]*>/g,tag=>{
        const code=attrs(tag).paint_color??'';
        if(!code||code==='0')return tag;
        let info=remappedPaint.get(code);
        if(!info){info=inspectPaint(code,source.n,mapping,config.filament_colour.length);if(remappedPaint.size<100000)remappedPaint.set(code,info);}
        maxDestinationPaint=Math.max(maxDestinationPaint,info.maxState);
        if(!info.changed)return tag;
        stat.paintedTrianglesRemapped++;
        if(info.split)stat.subdividedTrianglesRemapped++;
        return setAttr(tag,'paint_color',info.code);
      });
    });
    docs.set(path,revised);
  }
  if(!optimiseOnly&&maxDestinationPaint>17)warnings.push('Extended surface paint uses destination slots up to '+maxDestinationPaint+'. '+(maxDestinationPaint<=23?'Slots up to 23 have worked in an M1D slice-preview test.':'Slots above 23 have not yet been verified in the M1D slicer.')+' Check all painted colours in your slicer before printing.');
  let placement=null;
  if(!optimiseOnly){
  progress('Checking placement and destination settings…');
  const rootNow=docs.get(ROOT),build=blocks(rootNow,'build');assert(build.length===1,'Missing or unusual build section');
  const items=tags(build[0],'item');assert(items.length,'Build has no printable instances.');
  const b=bounds();
  for(const tag of items){
    const a=attrs(tag),obj=objects.get(ROOT+'#'+a.objectid),m=transform(a.transform);
    assert(obj,'Build instance refers to missing root object');
    if(obj.mesh){for(const p of corners(meshes.get(obj.mesh).b))extend(b,point(m,p));}
    else for(const c of obj.components){
      const mesh=meshes.get(c.key);assert(mesh,'Nested components not supported');
      for(const p of corners(mesh.b))extend(b,point(m,point(c.m,p)));
    }
  }
  const bed=printableBounds(config),dx=options.centre?(bed.min[0]+bed.max[0]-b.min[0]-b.max[0])/2:0,dy=options.centre?(bed.min[1]+bed.max[1]-b.min[1]-b.max[1])/2:0;
  assert(b.min[0]+dx>=bed.min[0]-0.001&&b.max[0]+dx<=bed.max[0]+0.001&&b.min[1]+dy>=bed.min[1]-0.001&&b.max[1]+dy<=bed.max[1]+0.001&&b.min[2]>=-0.01&&b.max[2]<=bed.max[2]+0.001,'Model bounds exceed the common printable volume. Try centring or arrange in the source slicer.');
  let finalRoot=rootNow.replace(/<build\b[^>]*>[\s\S]*?<\/build>/,blk=>blk.replace(/<item\b[^>]*>/g,tag=>{
    if(!dx&&!dy)return tag;
    const a=attrs(tag),m=[...transform(a.transform)];m[9]+=dx;m[10]+=dy;return setAttr(tag,'transform',m.join(' '));
  }));
  // Preserve attribution and geometry; remove source-generated cached slice artifacts.
  finalRoot=finalRoot.replace(/(<metadata\s+name="Application">)[^<]*(<\/metadata>)/,(_,a,z)=>a+'BambuStudio-'+esc(config.version??'02.08.01.55')+z);
  docs.set(ROOT,finalRoot);
  model=model.replace(/<plate\b[^>]*>[\s\S]*?<\/plate>/g,plate=>{
    for(const [key,val] of Object.entries({filament_map_mode:config.filament_map_mode,filament_maps:config.filament_map.join(' '),filament_volume_maps:config.filament_volume_map.join(' ')}))plate=setMeta(plate,key,val);
    return plate;
  });
  // Bambu's newer volume-specific assembly metadata is not used by the native M1D reference.
  model=model.replace(/<assemble_item\b[^>]*\/\s*>/g,tag=>attrs(tag).volume_id!==undefined?'':tag);
  // Refuse other explicit part overrides whose filament IDs would require special handling.
  for(const tag of tags(model,'metadata')){
    const a=attrs(tag);if(a.key&&a.key!=='extruder'&&/^(?:.*_filament(?:_id)?|.*_extruder(?:_id)?)$/.test(a.key)&&Number(a.value)>0)throw Error('Unsupported object-level filament override '+a.key);
  }
  placement={bounds:b,bed,translation:[dx,dy,0]};
  }
  progress('Writing unsliced 3MF…');
  for(const name of zip.names()){
    if(/(?:\.gcode(?:\.md5)?$|^Metadata\/plate_\d+\.json$|^Metadata\/slice_info\.config$|^Metadata\/filament_sequence\.json$|^Metadata\/.*(?:\.gcode|\.bgcode|\.gcode\.3mf)(?:\..*)?$)/i.test(name)||(!optimiseOnly&&/^Metadata\/filament_settings_\d+\.config$/i.test(name)))zip.delete(name);
  }
  for(const [path,xml] of docs)await zip.set(path,xml);
  if(!optimiseOnly)await zip.set(PROJECT,JSON.stringify(config,null,2));
  await zip.set(MODEL,model);
  await zip.set('Metadata/slice_info.config','<?xml version="1.0" encoding="UTF-8"?>\n<config><header><header_item key="X-BBL-Client-Type" value="slicer"/><header_item key="X-BBL-Client-Version" value="'+esc(config.version??'02.08.01.55')+'"/></header></config>');
  await zip.set('Metadata/filament_sequence.json',JSON.stringify(Object.fromEntries(Array.from({length:plateCount},(_,i)=>['plate_'+(i+1),{nozzle_sequence:[],optimal_assignment:[],sequence:[]}]))));
  let presetIndex=0;const seen=new Set();
  for(const preset of result.presets){if(seen.has(preset.name))continue;seen.add(preset.name);await zip.set('Metadata/filament_settings_'+(++presetIndex)+'.config',JSON.stringify(preset,null,2));}
  warnings.push('Original preview images are retained; re-slice in your slicer to regenerate accurate plate previews.');
  warnings.push('Review destination printer, filament and process settings before slicing; no printer-ready G-code is exported.');
  return {blob:zip.blob(),stats:stat,mapping,warnings,config,placement,presetMatches:result.presetMatches};
}
