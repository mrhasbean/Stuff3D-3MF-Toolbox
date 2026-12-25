import {Zip} from './zip.mjs';
export const VERSION='0.1.0';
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
  const n=cfg.filament_colour.length;assert(n<=64,'More than 64 filament slots unsupported.');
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
  for(const p of source.physical){
    const matches=target.physical.filter(t=>t.colour.toUpperCase()===p.colour.toUpperCase()&&t.type===p.type&&!used.has(t.id));
    if(matches.length===1){result[p.id]=matches[0].id;used.add(matches[0].id);}
  }
  return result;
}
function targetProject(profile){
  const t=sourceProject(profile.config);
  assert(t.printer==='Sovol M1D','v0.1 supports native Sovol M1D destination profiles only.');
  assert(t.physical.length===7&&t.physical.every((p,i)=>p.id===i+1),'Destination must have seven physical slots before virtual mixes.');
  assert(profile.config.nozzle_diameter?.length===7&&profile.config.extruder_printable_area?.length===7,'Unexpected M1D machine schema.');
  assert(profile.config.filament_map?.slice(0,7).every((x,i)=>Number(x)===i+1),'Destination physical filament-to-tool mapping must be 1–7.');
  return t;
}
export function inspectProfile(profile){return targetProject(profile);}
export function configure(src,profile,schema,map){
  const s=sourceProject(src),t=targetProject(profile),d=copy(profile.config),n=t.n,P=t.physical.length,m=s.mixed.length,outN=P+m;
  const oldIds=[],variantRows=[],mapping={},used=new Set(),presets=[],warnings=[];
  for(const p of s.physical){
    const k=Number(map[p.id]),target=t.physical.find(x=>x.id===k);
    assert(target,'Choose a destination for source filament '+p.id);
    assert(!used.has(k),'Source physical filaments must map to different destination tools.');
    assert(target.type===p.type,'Material mismatch on source filament '+p.id+' ('+p.type+' → '+target.type+').');
    if(target.colour.toUpperCase()!==p.colour.toUpperCase())warnings.push('Source slot '+p.id+' mapped to a different physical colour (destination '+k+').');
    used.add(k);mapping[p.id]=k;
  }
  for(let i=1;i<=P;i++)oldIds.push(i);
  if(m){
    assert(t.mixed.length>0,'Import a destination project with at least one native mixed filament.');
    assert(String(d.enable_mixed_color_sublayer)==='1','Destination mixed colour sublayers are disabled.');
    assert(String(d.enable_m1d_thin_mixed_sublayers)==='1'&&d.min_layer_height?.every(x=>Number(x)<=0.01),'Destination lacks the tested 0.01 mm M1D thin-sublayer configuration.');
  }
  for(let i=0;i<m;i++){
    const mix=s.mixed[i],comps=mix.components.map(k=>mapping[k]);
    const old=t.mixed.find(x=>x.components.join(',')===comps.join(',')&&x.type===mix.type)??t.mixed.find(x=>x.type===mix.type);
    assert(old,'No matching native virtual filament material template for source slot '+mix.id);
    oldIds.push(old.id);mapping[mix.id]=P+i+1;
  }
  const self=d.filament_self_index;assert(Array.isArray(self)&&self.every(x=>Number(x)>=1&&Number(x)<=n),'Unsupported destination filament variant indices.');
  for(let i=0;i<outN;i++){
    const rows=self.map((k,j)=>Number(k)===oldIds[i]?j:-1).filter(j=>j>=0);
    assert(rows.length,'Missing destination variant for filament '+oldIds[i]);
    for(const row of rows)variantRows.push({row,id:i+1});
  }
  const known=new Set([...schema.slot,...schema.variant,'flush_volumes_matrix','flush_volumes_vector','different_settings_to_system','inherits_group']);
  if(outN!==n)for(const [key,val] of Object.entries(d)){
    if(!known.has(key)&&Array.isArray(val)&&key.startsWith('filament_')&&val.length>1)throw Error('Cannot safely resize unknown destination array: '+key);
  }
  for(const key of schema.slot){
    assert(Array.isArray(d[key])&&d[key].length===n,'Destination slot-array schema mismatch: '+key);
    d[key]=oldIds.map(id=>d[key][id-1]);
  }
  for(const key of schema.variant){
    assert(Array.isArray(d[key])&&d[key].length===self.length,'Destination variant-array schema mismatch: '+key);
    d[key]=variantRows.map(({row,id})=>key==='filament_self_index'?String(id):d[key][row]);
  }
  for(const key of ['different_settings_to_system','inherits_group']){
    const old=d[key];assert(Array.isArray(old)&&old.length===n+2,'Destination grouped settings schema mismatch: '+key);
    d[key]=[old[0],...oldIds.map(id=>old[id]),old[n+1]];
  }
  const matrix=d.flush_volumes_matrix,vector=d.flush_volumes_vector;
  assert(Array.isArray(matrix)&&matrix.length%(n*n)===0&&matrix.length>0,'Invalid flush matrix.');
  assert(Array.isArray(vector)&&vector.length===2*n,'Invalid flush vector.');
  d.flush_volumes_matrix=[];
  for(let block=0;block<matrix.length/(n*n);block++)for(let i=0;i<outN;i++)for(let j=0;j<outN;j++){
    d.flush_volumes_matrix.push(i===j?'0':oldIds[i]===oldIds[j]?'280':matrix[block*n*n+(oldIds[i]-1)*n+oldIds[j]-1]);
  }
  d.flush_volumes_vector=oldIds.flatMap(id=>vector.slice(2*(id-1),2*id));
  d.filament_map=Array.from({length:outN},(_,i)=>String(i<P?i+1:1));
  d.filament_nozzle_map=Array(outN).fill('0');d.filament_volume_map=Array(outN).fill('0');
  const originalNames=profile.config.filament_settings_id;
  for(let i=0;i<outN;i++){
    const oldName=originalNames[oldIds[i]-1];
    const native=profile.presets?.find(p=>p.name===oldName||p.filament_settings_id?.[0]===oldName);
    if(i<P){if(native)presets.push(copy(native));continue;}
    const mix=s.mixed[i-P],a=mix.id-1,comps=mix.components.map(k=>mapping[k]);
    for(const k of MIX)d[k][i]=src[k][a];
    d.filament_mixed_components[i]=comps.join(',');
    d.filament_colour[i]=src.filament_colour[a];d.filament_multi_colour[i]=src.filament_multi_colour?.[a]??src.filament_colour[a];
    const name='Stuff3D virtual mix '+(i-P+1);d.filament_settings_id[i]=name;d.filament_ids[i]='';
    const example=native??profile.mixedPreset;
    if(example){
      const preset=copy(example);preset.name=name;preset.filament_settings_id=[name];preset.inherits='';preset.from='project';presets.push(preset);
    }else warnings.push('No separate native preset for virtual slot '+(i+1)+'; embedded project settings will be used.');
  }
  if(m)d.enable_mixed_color_sublayer='1';
  // Project-specific external post-processing hooks and network settings are not transferred.
  d.post_process=[];
  for(const k of Object.keys(d))if(/print_host|printhost|password|api_key|apikey|serial_number|access_code|device_id|user_id|username|token|webui|certificate/i.test(k))delete d[k];
  return {config:d,presets,mapping,warnings,source:s,target:t};
}
export function decodePaint(code){
  if(code===undefined||code===''||code==='0')return 0;
  const s=code.toUpperCase();
  if(s==='4')return 1;if(s==='8')return 2;
  // Whole-face states use a final C escape nibble, preceded by state-3.
  if(/^[0-9A-E]C$/.test(s))return parseInt(s[0],16)+3;
  return null;
}
export function encodePaint(id){
  assert(Number.isInteger(id)&&id>=0&&id<=17,'Unsupported colour state '+id+'; extended paint encoding is not implemented.');
  return id===0?'0':id===1?'4':id===2?'8':(id-3).toString(16).toUpperCase()+'C';
}
const identity=[1,0,0,0,1,0,0,0,1,0,0,0];
function transform(s){if(s===undefined)return identity;const a=s.trim().split(/\s+/).map(Number);assert(a.length===12&&a.every(Number.isFinite),'Invalid 3MF transform');return a;}
function point(m,p){return [m[0]*p[0]+m[3]*p[1]+m[6]*p[2]+m[9],m[1]*p[0]+m[4]*p[1]+m[7]*p[2]+m[10],m[2]*p[0]+m[5]*p[1]+m[8]*p[2]+m[11]];}
function bounds(){return {min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};}
function extend(b,p){for(let i=0;i<3;i++){b.min[i]=Math.min(b.min[i],p[i]);b.max[i]=Math.max(b.max[i],p[i]);}}
function corners(b){const a=[];for(const x of [b.min[0],b.max[0]])for(const y of [b.min[1],b.max[1]])for(const z of [b.min[2],b.max[2]])a.push([x,y,z]);return a;}
function remap(id,map,allowInherit=false){const n=Number(id);if(allowInherit&&n===0)return '0';assert(Number.isInteger(n)&&map[n]!==undefined,'Invalid source filament slot '+id);return String(map[n]);}
function meshInfo(block){
  const b=bounds();let vertices=0,triangles=0,uniform=null,unpainted=0,painted=0,complex=false;
  for(const m of block.matchAll(/<vertex\b[^>]*>/g)){
    const a=attrs(m[0]),p=[Number(a.x),Number(a.y),Number(a.z)];assert(p.every(Number.isFinite),'Invalid mesh vertex');extend(b,p);vertices++;
  }
  for(const m of block.matchAll(/<triangle\b[^>]*>/g)){
    const tag=m[0],a=attrs(tag);triangles++;
    assert(['v1','v2','v3'].every(k=>a[k]!==undefined&&Number.isInteger(Number(a[k]))&&Number(a[k])>=0&&Number(a[k])<vertices),'Invalid triangle vertex index');
    assert(!('pid' in a||'p1' in a||'p2' in a||'p3' in a),'3MF material-resource triangles are unsupported.');
    const c=decodePaint(a.paint_color);
    if(c===null){complex=true;continue;}
    if(c===0)unpainted++;else{painted++;if(uniform===null)uniform=c;else if(uniform!==c)uniform=-1;}
  }
  assert(vertices&&triangles,'Empty mesh');
  return {b,vertices,triangles,uniform:!unpainted&&!complex&&uniform>0?uniform:null,painted,complex};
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
  const zip=new Zip(data),src=JSON.parse(await zip.text(PROJECT));
  const result=configure(src,profile,schema,selection),{config,mapping,warnings}=result;
  const identityMap=Object.entries(mapping).every(([a,b])=>Number(a)===b);
  const optimise=options.optimise!==false;
  for(const path of zip.names()){
    if(/(?:custom_gcode|layer_config_ranges|layer_height_profile)/i.test(path))throw Error('Project contains per-layer settings/custom commands. v0.1 will not silently discard or transplant them: '+path);
  }
  progress('Inspecting model and paint data…');
  const root=xmlSafe(await zip.text(ROOT),ROOT);
  assert(attrs(tags(root,'model')[0]).unit==='millimeter','Only millimetre models are supported.');
  let model=xmlSafe(await zip.text(MODEL),MODEL);
  assert(blocks(model,'plate').length===1,'Only one build plate is supported in v0.1.');
  const objects=new Map(),docs=new Map(),meshes=new Map();
  for(const path of zip.names().filter(n=>n.startsWith('3D/')&&n.endsWith('.model'))){
    const xml=path===ROOT?root:xmlSafe(await zip.text(path),path);docs.set(path,xml);
    for(const block of blocks(xml,'object')){
      const id=attrs(op(block)).id;assert(id!==undefined,'Model object has no ID');
      const key=path+'#'+id;assert(!objects.has(key),'Duplicate mesh object ID '+key);
      const components=tags(block,'component').map(tag=>attrs(tag));
      if(/<mesh\b/.test(block)){
        const info=meshInfo(block);meshes.set(key,{...info,block,path,id,strip:false});
        objects.set(key,{mesh:key});
      }else{
        assert(components.length,'Unsupported empty/component object '+key);
        objects.set(key,{components:components.map(c=>({key:(c['p:path']??path).replace(/^\//,'')+'#'+c.objectid,id:c.objectid,m:transform(c.transform)}))});
      }
    }
  }
  const stat={parts:0,optimised:0,redundant:0,reassigned:0,triangles:0,vertices:0,paintedTrianglesRemoved:0,paintedTrianglesRemapped:0};
  for(const mesh of meshes.values()){stat.vertices+=mesh.vertices;stat.triangles+=mesh.triangles;if(mesh.complex&&!identityMap)throw Error('Subdivided colour painting detected. Its remapping is not yet supported; no file was changed.');}
  const processed=new Set();
  model=model.replace(/<object\b[^>]*>[\s\S]*?<\/object>/g,block=>{
    const id=attrs(op(block)).id,obj=objects.get(ROOT+'#'+id);assert(obj,'Model settings refer to missing root object '+id);
    const parts=blocks(block,'part');assert(parts.length,'Object has no parts: '+id);
    const prefix=block.slice(0,block.indexOf(parts[0])),base=meta(prefix,'extruder')??'1';
    let newPrefix=setMeta(prefix,'extruder',remap(base,mapping),true);
    let updated=block.slice(prefix.length).replace(/<part\b[^>]*>[\s\S]*?<\/part>/g,part=>{
      const at=attrs(op(part)),ref=obj.mesh?{key:obj.mesh}:obj.components.find(c=>c.id===at.id);
      assert(ref&&meshes.has(ref.key),'Cannot match part '+at.id+' to a direct mesh; nested or unusual components not yet supported.');
      assert(!obj.components||obj.components.filter(c=>c.id===at.id).length===1,'Ambiguous component ID '+at.id);
      const mesh=meshes.get(ref.key),original=meta(part,'extruder'),effective=original&&original!=='0'?original:base;
      const uniform=mesh.uniform;
      let value=original===undefined?undefined:remap(original,mapping,true);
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
      if(identityMap)return block;
      return block.replace(/<triangle\b[^>]*>/g,tag=>{
        const c=decodePaint(attrs(tag).paint_color);assert(c!==null,'Unsupported subdivided colour painting');
        if(!c)return tag;
        const next=Number(remap(c,mapping));if(next===c)return tag;
        stat.paintedTrianglesRemapped++;return setAttr(tag,'paint_color',encodePaint(next));
      });
    });
    docs.set(path,revised);
  }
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
  progress('Writing unsliced 3MF…');
  for(const name of zip.names()){
    if(/(?:\.gcode(?:\.md5)?$|^Metadata\/filament_settings_\d+\.config$|^Metadata\/plate_\d+\.json$|^Metadata\/slice_info\.config$|^Metadata\/filament_sequence\.json$|^Metadata\/.*(?:\.gcode|\.bgcode|\.gcode\.3mf)(?:\..*)?$)/i.test(name))zip.delete(name);
  }
  for(const [path,xml] of docs)await zip.set(path,xml);
  await zip.set(PROJECT,JSON.stringify(config,null,2));
  await zip.set(MODEL,model);
  await zip.set('Metadata/slice_info.config','<?xml version="1.0" encoding="UTF-8"?>\n<config><header><header_item key="X-BBL-Client-Type" value="slicer"/><header_item key="X-BBL-Client-Version" value="'+esc(config.version??'02.08.01.55')+'"/></header></config>');
  await zip.set('Metadata/filament_sequence.json',JSON.stringify({plate_1:{nozzle_sequence:[],optimal_assignment:[],sequence:[]}}));
  let presetIndex=0;const seen=new Set();
  for(const preset of result.presets){if(seen.has(preset.name))continue;seen.add(preset.name);await zip.set('Metadata/filament_settings_'+(++presetIndex)+'.config',JSON.stringify(preset,null,2));}
  warnings.push('Original preview images are retained; re-slice in your M1D slicer to regenerate accurate plate previews.');
  warnings.push('Review destination printer, filament and process settings before slicing; no printer-ready G-code is exported.');
  return {blob:zip.blob(),stats:stat,mapping,warnings,config,placement:{bounds:b,bed,translation:[dx,dy,0]}};
}
