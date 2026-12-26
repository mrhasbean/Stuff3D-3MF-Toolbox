import {inspect,inspectProfile,profileFrom3mf,autoMap,presetPlan} from './converter.mjs?v=0.2.2';
const $=id=>document.getElementById(id);
let sourceFile,source,profile,target,schema,builtin,selection={},worker,output,outputName,busy=false,revision=0,targetRevision=0;
function element(tag,text,cls){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;}
function metric(parent,label,value){const x=element('div',undefined,'metric');x.append(element('strong',String(value)),element('span',label));parent.append(x);}
function status(message,error=false){$('progress').textContent=message;$('progress').classList.toggle('error',error);}
function clearOutput(){output=null;$('result').hidden=true;$('download').hidden=true;}
const only=()=>$('destination').value==='optimise';
const hasMixes=()=>Boolean(source?.mixed.length);
function currentPlan(){return source&&profile&&target&&!only()?presetPlan(source,profile,selection):[];}
function summary(){
  const box=$('summary');box.replaceChildren();
  const row=(label,value)=>{const x=element('div');x.append(element('span',label),element('strong',String(value)));box.append(x);};
  if(source){
    row('Source',source.printer);
    row('Destination',only()?source.printer+' (unchanged)':target?.printer??'Select profile');
    row('Virtual mixes',source.mixed.length);
    if(!only()){row('Physical tools mapped',Object.values(selection).filter(Boolean).length+' / '+source.physical.length);if(hasMixes())row('Filament order','Source order preserved');}
  }else box.append(element('span','Awaiting source project','muted'));
  const ids=source?.physical.map(p=>Number(selection[p.id]))??[];
  const missing=currentPlan().filter(p=>!p.preset);
  const overCapacity=Boolean(source&&target&&source.physical.length>target.physical.length);
  $('preset-error').hidden=!missing.length&&!overCapacity;
  $('preset-error').textContent=overCapacity?'This project needs '+source.physical.length+' physical filaments; the destination supports '+target.physical.length+'.':missing.length?'No verified destination preset for '+[...new Set(missing.map(p=>p.type))].join(', ')+'. Import a native M1D project with the equivalent generic or branded preset.':'';
  $('convert').disabled=busy||!source||(only()?!$('optimise').checked:(!target||!schema||overCapacity||ids.some(id=>!id)||new Set(ids).size!==ids.length||missing.length>0));
  $('convert').firstChild.textContent=only()?'Optimise & download ':'Convert & download ';
}
function renderMaps(){
  const panel=$('mapping-content'),body=$('mapping');body.replaceChildren();$('mixes').replaceChildren();
  $('mapping-panel').hidden=only();
  $('mapping-title').textContent=hasMixes()?'Filament summary':'Filament mapping';
  $('mapping-policy').hidden=!hasMixes();
  $('mapping-policy').textContent=hasMixes()?'Mixed filaments detected. Source filament order is preserved automatically to protect gradient appearance. Unused physical tools retain the destination template colours.':'';
  panel.hidden=!source||!target||only();$('mapping-empty').hidden=!!(source&&target);
  if(!source||!target||only()){summary();return;}
  const plan=currentPlan();
  for(const p of source.physical){
    const tr=element('tr'),td=element('td'),slot=element('div',undefined,'slot'),swatch=element('span',undefined,'swatch');swatch.style.background=p.colour;
    const label=element('span','Slot '+p.id);label.append(element('small',p.colour+' · '+p.type));if(p.name)label.append(element('small',p.name));slot.append(swatch,label);td.append(slot);
    const arr=element('td','→'),dest=element('td');
    if(hasMixes()){
      const tool=selection[p.id];
      dest.append(element('strong',tool?'Tool '+tool+' (T'+(tool-1)+')':'No available tool','fixed-tool'));
    }else{
      const select=element('select');
      select.setAttribute('aria-label','Destination tool for source slot '+p.id);
      const blank=element('option','Choose tool…');blank.value='';select.append(blank);
      for(const t of target.physical){const o=element('option','Tool '+t.id+' (template '+t.colour+')');o.value=t.id;select.append(o);}
      select.value=selection[p.id]??'';select.addEventListener('change',()=>{selection[p.id]=Number(select.value)||undefined;clearOutput();renderMaps();status('');});
      dest.append(select);
    }
    const chosen=plan.find(x=>x.source===p.id);
    dest.append(element('div',chosen?.preset??'No compatible preset','preset-name'),element('small',chosen?.kind??'','preset-kind'+(!chosen?.preset?' missing':'')));tr.append(td,arr,dest);body.append(tr);
  }
  renderMixes();summary();
}
function renderMixes(){
  const box=$('mixes');box.replaceChildren();if(!source?.mixed.length)return;
  box.append(element('h3','Virtual mixed filaments'));
  for(let i=0;i<source.mixed.length;i++){
    const m=source.mixed[i],row=element('div',undefined,'mixrow'),bar=element('span',undefined,'mixbar');
    bar.style.background='linear-gradient(90deg,'+m.components.map(id=>source.physical.find(p=>p.id===id).colour).join(',')+')';
    row.append(bar,element('strong','Slot '+m.id+' → '+(target.physical.length+i+1)),element('span','Tools '+m.components.map(id=>selection[id]??'?').join(' + ')+(m.gradient==='1'?' · Gradient':'')+(m.perPart==='1'?' · Per-part':''),'detail'));box.append(row);
  }
}
function mapNew(){selection=source&&target?autoMap(source,target):{};renderMaps();}
function renderTarget(){
  const info=$('destination-info');info.replaceChildren();
  if(only()){metric(info,'Printer','Unchanged');metric(info,'Presets','Unchanged');metric(info,'Placement','Unchanged');return;}
  if(target){metric(info,'Physical tools',target.physical.length);metric(info,'Process layer',profile.config.layer_height+' mm');metric(info,'Min. sublayer',profile.config.min_layer_height[0]+' mm');}
}
async function openSource(file){
  if(!file||busy)return;const token=++revision;source=null;sourceFile=null;clearOutput();$('source-info').hidden=true;
  $('source-label').textContent=file.name;$('source-sub').textContent='Reading project…';status('Reading source project…');mapNew();
  try{
    const value=await inspect(await file.arrayBuffer());if(token!==revision)return;
    sourceFile=file;source=value;$('source-sub').textContent=(file.size/1048576).toFixed(1)+' MiB · '+value.printer;
    const info=$('source-info');info.replaceChildren();metric(info,'Physical filaments',source.physical.length);metric(info,'Mixed filaments',source.mixed.length);metric(info,'Layer height',source.layer+' mm');info.hidden=false;mapNew();status('');
  }catch(e){if(token!==revision)return;$('source-sub').textContent='Could not open project';mapNew();status(e.message,true);}
}
function setProfile(p){profile=p;target=inspectProfile(p);renderTarget();mapNew();}
function download(){
  if(!output)return;const url=URL.createObjectURL(output),a=element('a');a.href=url;a.download=outputName;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function setBusy(value){
  busy=value;for(const id of ['source','custom','destination','optimise','centre'])$(id).disabled=value;
  $('centre').disabled=value||only();
  for(const e of $('mapping').querySelectorAll('select'))e.disabled=value;summary();
}
$('source').addEventListener('change',e=>openSource(e.target.files[0]));
$('drop').addEventListener('dragover',e=>{e.preventDefault();if(!busy)$('drop').classList.add('active');});
$('drop').addEventListener('dragleave',()=>$('drop').classList.remove('active'));
$('drop').addEventListener('drop',e=>{e.preventDefault();$('drop').classList.remove('active');openSource(e.dataTransfer.files[0]);});
$('destination').addEventListener('change',()=>{
  ++targetRevision;clearOutput();$('custom-wrap').hidden=$('destination').value!=='custom';
  $('centre-wrap').hidden=only();$('centre').disabled=only();
  $('profile-hint').textContent=only()?'Keep the source printer, process, filament settings and layout. Only remove redundant colour painting.':'Uses verified destination machine, process and material presets. Review these in your slicer before printing.';
  if($('destination').value==='builtin'){if(builtin)setProfile(builtin);status('');}
  else if(only()){target=null;profile=null;$('optimise').checked=true;renderTarget();mapNew();status('');}
  else{target=null;profile=null;renderTarget();mapNew();status('Choose a saved native M1D project.');}
});
$('custom').addEventListener('change',async e=>{
  const file=e.target.files[0];if(!file)return;const token=++targetRevision;clearOutput();target=null;renderTarget();mapNew();status('Reading destination settings…');
  try{const p=await profileFrom3mf(await file.arrayBuffer());if(token!==targetRevision)return;setProfile({...p,catalog:builtin?[builtin]:[]});status('');}
  catch(err){if(token!==targetRevision)return;target=null;renderTarget();mapNew();status(err.message,true);}
});
for(const id of ['optimise','centre'])$(id).addEventListener('change',()=>{clearOutput();status('');summary();});
$('download').addEventListener('click',download);
$('convert').addEventListener('click',()=>{
  if(busy||!sourceFile||(!only()&&!target))return;clearOutput();setBusy(true);status('Starting local conversion…');
  try{
    worker=new Worker(new URL('./worker.mjs?v=0.2.2',import.meta.url),{type:'module'});
    const stop=()=>{worker?.terminate();worker=null;setBusy(false);};
    worker.onerror=e=>{stop();status(e.message||'Conversion worker failed.',true);};
    worker.onmessage=({data})=>{
      if(data.kind==='progress'){status(data.message);return;}
      if(data.kind==='error'){stop();status(data.message,true);return;}
      if(data.kind==='done'){
        output=data.blob;outputName=sourceFile.name.replace(/\.3mf$/i,'')+(only()?'-Optimised.3mf':'-M1D.3mf');const {stats,warnings,presetMatches}=data;stop();
        const box=$('result');box.replaceChildren();box.className='result';box.hidden=false;box.append(element('strong','Conversion complete'));
        const dl=element('dl');for(const [k,v] of Object.entries({'Parts inspected':stats.parts,'Paint removed from parts':stats.optimised,'Already matched':stats.redundant,'Reassigned parts':stats.reassigned,'Triangles (unchanged)':stats.triangles,'Painted faces removed':stats.paintedTrianglesRemoved,'Painted faces remapped':stats.paintedTrianglesRemapped,'Subdivided faces remapped':stats.subdividedTrianglesRemapped,'Output size':(output.size/1048576).toFixed(1)+' MiB'})){dl.append(element('dt',k),element('dd',typeof v==='number'?v.toLocaleString('en-AU'):v));}box.append(dl);
        if(presetMatches?.length){const list=element('ul');for(const match of presetMatches)list.append(element('li','Source '+match.source+' → tool '+match.tool+': '+match.preset+' ('+match.kind+')'));box.append(element('h3','Filament presets'),list);}
        const ul=element('ul');for(const w of warnings)ul.append(element('li',w));box.append(ul);$('download').hidden=false;status('Exported unsliced 3MF. Open it in your slicer and inspect the colour preview.');download();
      }
    };
    worker.postMessage({source:sourceFile,profile,schema,map:selection,options:{mode:only()?'optimise':'convert',optimise:$('optimise').checked,centre:!only()&&$('centre').checked}});
  }catch(e){worker?.terminate();worker=null;setBusy(false);status(e.message,true);}
});
async function init(){
  try{
    if(typeof CompressionStream==='undefined'||typeof DecompressionStream==='undefined')throw Error('Use a current Chrome, Edge or Firefox browser with native ZIP compression support.');
    const get=async path=>{const response=await fetch(path);if(!response.ok)throw Error('Unable to load '+path);return response.json();};
    const [config,sc,mixedPreset]=await Promise.all([get('./profiles/m1d.json'),get('./profiles/m1d-schema.json'),get('./profiles/mixed-pla.json')]);schema=sc;builtin={config,mixedPreset};if($('destination').value==='builtin')setProfile(builtin);
  }catch(e){status(e.message,true);}
}
init();
