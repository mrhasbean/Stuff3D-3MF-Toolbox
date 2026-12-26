import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {inspect,inspectProfile,autoMap,configure,convert,decodePaint,encodePaint,inspectPaint,presetPlan} from '../converter.mjs';
import {Zip} from '../zip.mjs';
const json=async p=>JSON.parse(await readFile(new URL(p,import.meta.url),'utf8'));
const config=await json('../profiles/m1d.json'),schema=await json('../profiles/m1d-schema.json'),mixedPreset=await json('../profiles/mixed-pla.json'),profile={config,mixedPreset};
const sourceConfig={
  printer_model:'Synthetic source',version:'02.09.02.62',layer_height:'0.2',
  filament_colour:['#000000','#FFFFFF','#E24585','#FCE300','#0090DA','#519E57'],
  filament_type:Array(6).fill('PLA'),filament_settings_id:Array(6).fill('PLA'),
  filament_is_mixed:['0','0','0','0','0','1'],
  filament_mixed_components:['','','','','','4,5'],
  filament_mixed_gradient:['0','0','0','0','0','1'],
  filament_mixed_gradient_curve:Array(6).fill(''),
  filament_mixed_gradient_per_part:['0','0','0','0','0','1'],
  filament_mixed_gradient_range:['','','','','','0.9,0.1'],
  filament_mixed_sublayer_ratios:['','','','','','0.5,0.5'],
  filament_multi_colour:['#000000','#FFFFFF','#E24585','#FCE300','#0090DA','#519E57']
};
function solidConfig(){const cfg=structuredClone(sourceConfig);cfg.filament_is_mixed=Array(6).fill('0');for(const key of Object.keys(cfg).filter(k=>k.startsWith('filament_mixed_')))cfg[key]=Array(6).fill(key==='filament_mixed_gradient'||key==='filament_mixed_gradient_per_part'?'0':'');return cfg;}
function emptyZip(){const a=new Uint8Array(22);new DataView(a.buffer).setUint32(0,0x06054b50,true);return new Zip(a);}
const root='<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><metadata name="Application">BambuStudio-test</metadata><resources><object id="2" type="model"><components><component p:path="/3D/Objects/one.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object></resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 100 0"/></build></model>';
const settings='<config><object id="2"><metadata key="extruder" value="1"/><part id="1" subtype="normal_part"><metadata key="extruder" value="1"/></part></object><plate><metadata key="plater_id" value="1"/></plate><assemble/></config>';
const mesh=(paint=['3C','3C','3C','3C'])=>'<model unit="millimeter"><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices><triangles>'+[[0,2,1],[0,1,3],[1,2,3],[2,0,3]].map((v,i)=>'<triangle v1="'+v[0]+'" v2="'+v[1]+'" v3="'+v[2]+'" paint_seam="4"'+(paint[i]?' paint_color="'+paint[i]+'"':'')+'/>').join('')+'</triangles></mesh></object></resources></model>';
async function fixture(paint,cfg=sourceConfig){const z=emptyZip();await z.set('3D/3dmodel.model',root);await z.set('3D/Objects/one.model',mesh(paint));await z.set('Metadata/model_settings.config',settings);await z.set('Metadata/project_settings.config',JSON.stringify(cfg));await z.set('Metadata/plate_1.gcode','OLD GCODE');return z.blob().arrayBuffer();}
test('paint codec whole-face states only',()=>{for(let i=0;i<=64;i++)assert.equal(decodePaint(encodePaint(i)),i);assert.equal(decodePaint('0442'),null);assert.equal(decodePaint('3C'),6);assert.equal(encodePaint(19),'1FC');assert.equal(encodePaint(33),'0FFC');});
test('map, resize variants and retain gradient semantics',async()=>{
 const src=await fixture(),s=await inspect(src),t=inspectProfile(profile),m=autoMap(s,t);
 assert.deepEqual(m,{1:1,2:2,3:3,4:4,5:5});
 const r=configure(sourceConfig,profile,schema,m),d=r.config;
 assert.equal(d.filament_colour.length,8);assert.deepEqual(d.filament_colour.slice(0,5),sourceConfig.filament_colour.slice(0,5));assert.deepEqual(d.filament_colour.slice(5,7),config.filament_colour.slice(5,7));assert.equal(d.filament_mixed_components[7],'4,5');assert.equal(d.filament_mixed_gradient_per_part[7],'1');
 assert.equal(d.flush_volumes_matrix.length,7*8*8);
 assert.equal(d.filament_self_index.length,d.nozzle_temperature.length);assert.equal(d.filament_self_index.at(-1),'8');
 assert.equal(d.machine_start_gcode,config.machine_start_gcode);
});
test('whole part fill becomes a part assignment, geometry and seam painting unchanged',async()=>{
 const src=await fixture(),r=await convert(src,profile,schema,autoMap(await inspect(src),inspectProfile(profile)),{centre:true});
 const out=new Zip(await r.blob.arrayBuffer());
 assert.equal(r.stats.optimised,1);assert.equal(r.stats.reassigned,1);assert.equal(r.stats.paintedTrianglesRemoved,4);
 const xml=await out.text('3D/Objects/one.model');assert.equal(xml,mesh([null,null,null,null]));
 assert.match(await out.text('Metadata/model_settings.config'),/<part[^>]*><metadata key="extruder" value="8"/);
 assert.equal(out.has('Metadata/plate_1.gcode'),false);
});
test('simple multicolour painting remaps without changing seam tags',async()=>{
 const src=await fixture(['4','8','3C','3C']),r=await convert(src,profile,schema,autoMap(await inspect(src),inspectProfile(profile)),{optimise:true});
 const out=new Zip(await r.blob.arrayBuffer());assert.equal(r.stats.optimised,0);
 assert.equal(await out.text('3D/Objects/one.model'),mesh(['4','8','5C','5C']));
});
test('subdivided colour painting retains split geometry and remaps leaf IDs',async()=>{
 const src=await fixture(['03C42','3C','3C','3C']),r=await convert(src,profile,schema,autoMap(await inspect(src),inspectProfile(profile)),{optimise:true});
 const out=new Zip(await r.blob.arrayBuffer());
 assert.equal(await out.text('3D/Objects/one.model'),mesh(['05C42','5C','5C','5C']));
 assert.equal(r.stats.subdividedTriangles,1);assert.equal(r.stats.subdividedTrianglesRemapped,1);
 assert.equal(r.stats.paintedTrianglesRemapped,4);assert.equal(r.stats.optimised,0);
});
test('nested subdivisions and escaped colour leaves, zero remains inherit',()=>{
 // Traversal: split 1, split 2, states 0, 1, 6; state 2.
 const code='83C4021',out=inspectPaint(code,6,{1:2,2:1,3:3,4:4,5:5,6:8});
 assert.equal(out.code,'45C8021');assert.equal(out.leaves,4);assert.equal(out.split,true);assert.equal(out.uniform,null);
 assert.equal(inspectPaint('44443',6).uniform,1);
});
test('all subdivided leaves share one effective colour',async()=>{
 const src=await fixture(['3C3C1','3C3C1','3C3C1','3C3C1']),r=await convert(src,profile,schema,autoMap(await inspect(src),inspectProfile(profile)),{optimise:true});
 const out=new Zip(await r.blob.arrayBuffer());assert.equal(r.stats.optimised,1);assert.equal(r.stats.paintedTrianglesRemoved,4);assert.equal(await out.text('3D/Objects/one.model'),mesh([null,null,null,null]));
});
test('malformed paint streams, missing slots and out-of-range output states fail',()=>{
 assert.throws(()=>inspectPaint('1',6),/Truncated/);assert.throws(()=>inspectPaint('44',6),/Trailing/);
 assert.throws(()=>inspectPaint('EC',6),/missing source/);assert.throws(()=>inspectPaint('3C',6,{6:18},17),/destination paint range/);
 // Extended original states can be transferred to other destination states.
 assert.equal(inspectPaint('0FC',20,{18:7}).code,'4C');
});
test('recognised material gets verified generic fallback; exact brand wins',async()=>{
 const cfg=structuredClone(sourceConfig);cfg.filament_settings_id=['Random Brand PLA @BBL','eSUN PLA+ @BBL','Bambu PLA Basic @BBL','Another PLA','Generic PLA @BBL','PLA'];
 cfg.filament_colour[0]='#ABCDEF';
 const src=await fixture(undefined,cfg),s=await inspect(src),t=inspectProfile(profile),map=autoMap(s,t);
 assert.equal(Object.keys(map).length,5);assert.equal(new Set(Object.values(map)).size,5);
 const plan=presetPlan(s,profile,map);assert.equal(plan[0].preset,'Generic PLA @System');assert.equal(plan[0].kind,'Generic fallback');
 assert.equal(plan[1].preset,'eSUN PLA+ @System');assert.equal(plan[1].kind,'Exact preset');assert.equal(plan[2].preset,'Bambu PLA Basic @System');
 const r=configure(cfg,profile,schema,map);
 assert.equal(r.config.filament_colour[map[1]-1],'#ABCDEF');
 assert.equal(r.config.filament_settings_id[map[1]-1],'Generic PLA @System');
 const genericIndex=config.filament_self_index.indexOf('2'),outIndex=r.config.filament_self_index.indexOf(String(map[1]));
 assert.equal(r.config.nozzle_temperature[outIndex],config.nozzle_temperature[genericIndex]);
 assert.equal(r.config.filament_flow_ratio[outIndex],config.filament_flow_ratio[genericIndex]);
 cfg.filament_type[0]='PETG';assert.throws(()=>configure(cfg,profile,schema,map),/No verified native preset for PETG/);
});
test('optimisation-only retains source configuration and complex paint unchanged',async()=>{
 const src=await fixture(['0442','3C','3C','3C']),r=await convert(src,null,null,{}, {mode:'optimise',optimise:true,centre:true});
 const out=new Zip(await r.blob.arrayBuffer()),before=new Zip(src);
 assert.equal(await out.text('Metadata/project_settings.config'),await before.text('Metadata/project_settings.config'));
 assert.equal(await out.text('3D/3dmodel.model'),await before.text('3D/3dmodel.model'));
 assert.equal(await out.text('3D/Objects/one.model'),await before.text('3D/Objects/one.model'));
 assert.equal(out.has('Metadata/plate_1.gcode'),false);
 const fill=await fixture(),r2=await convert(fill,null,null,{}, {mode:'optimise'}),out2=new Zip(await r2.blob.arrayBuffer());
 assert.equal(await out2.text('3D/Objects/one.model'),mesh([null,null,null,null]));
 assert.match(await out2.text('Metadata/model_settings.config'),/<part[^>]*><metadata key="extruder" value="6"/);
});
test('incomplete mapping and duplicate destinations rejected',async()=>{
 const src=await fixture(undefined,solidConfig());await assert.rejects(()=>convert(src,profile,schema,{1:2}),/Choose a destination/);
 await assert.rejects(()=>convert(src,profile,schema,{1:2,2:2,3:3,4:4,5:5}),/different destination tools/);
});

test('extended paint states remap to virtual slots 19 and 20 without losing subdivisions',async()=>{
 const cfg=structuredClone(sourceConfig);
 for(let j=0;j<12;j++)for(const [k,v] of Object.entries(cfg))if(Array.isArray(v))v.push(v[5]);
 const src=await fixture(['EC','4EC1','0FC','4'],cfg),s=await inspect(src);
 assert.equal(s.n,18);
 const r=await convert(src,profile,schema,autoMap(s,inspectProfile(profile)),{optimise:true});
 const out=new Zip(await r.blob.arrayBuffer());
 assert.equal(r.config.filament_colour.length,20);assert.equal(r.mapping[17],19);assert.equal(r.mapping[18],20);
 assert.equal(await out.text('3D/Objects/one.model'),mesh(['1FC','41FC1','2FC','4']));
 assert.equal(r.stats.subdividedTrianglesRemapped,1);assert.equal(r.stats.paintedTrianglesRemapped,3);
 assert.ok(r.warnings.some(w=>w.includes('slots up to 20')));
 assert.equal(inspectPaint('41FC1',20).leaves,2);
});
test('extended paint codec handles multiple continuation nibbles and bounds',()=>{
 assert.equal(inspectPaint('EC',17,{17:19},19).code,'1FC');
 assert.equal(inspectPaint('4EC1',17,{1:2,17:33},33).code,'80FFC1');
 assert.equal(inspectPaint('2FC',20,{20:64},64).code,encodePaint(64));
 assert.throws(()=>inspectPaint('1FC',18),/missing source/);
 assert.throws(()=>inspectPaint('EC',17,{17:19},18),/destination paint range/);
});


test('mixed projects preserve source order even when an alternate map is supplied',async()=>{
 const cfg=structuredClone(sourceConfig);cfg.filament_colour[2]='#FCE300';cfg.filament_colour[3]='#E24585';
 cfg.filament_mixed_components[5]='4,3';cfg.filament_mixed_gradient_curve[5]='0.0000,0.9500|0.4500,0.9200|1.0000,0.0500';
 const src=await fixture(['3C','4','8','3C'],cfg),s=await inspect(src),t=inspectProfile(profile);
 assert.deepEqual(autoMap(s,t),{1:1,2:2,3:3,4:4,5:5});
 assert.deepEqual(presetPlan(s,profile,{1:2,2:1,3:4,4:3,5:5}).map(p=>p.tool),[1,2,3,4,5]);
 // A stale UI or API caller must not accidentally reverse tool order.
 const r=await convert(src,profile,schema,{1:2,2:1,3:4,4:3,5:5});
 assert.deepEqual(r.mapping,{1:1,2:2,3:3,4:4,5:5,6:8});
 assert.deepEqual(r.config.filament_colour.slice(0,5),cfg.filament_colour.slice(0,5));
 assert.equal(r.config.filament_mixed_components[7],'4,3');assert.equal(r.config.filament_mixed_gradient_curve[7],cfg.filament_mixed_gradient_curve[5]);
 assert.equal(await new Zip(await r.blob.arrayBuffer()).text('3D/Objects/one.model'),mesh(['5C','4','8','5C']));
});
test('mixed source with interleaved virtual slots retains relative physical and mix order',async()=>{
 const cfg=structuredClone(sourceConfig);for(const v of Object.values(cfg))if(Array.isArray(v))v.splice(1,0,v.pop());
 cfg.filament_mixed_components[1]='6,5';
 const src=await fixture(['8','3C','4','8'],cfg),s=await inspect(src),m=autoMap(s,inspectProfile(profile));
 assert.deepEqual(m,{1:1,3:2,4:3,5:4,6:5});
 const r=await convert(src,profile,schema,m);
 assert.equal(r.config.filament_mixed_components[7],'5,4');assert.deepEqual(r.mapping,{1:1,2:8,3:2,4:3,5:4,6:5});
 assert.equal(await new Zip(await r.blob.arrayBuffer()).text('3D/Objects/one.model'),mesh(['5C','2C','4','5C']));
});
test('solid projects default to colour matching and honour manual paint remapping',async()=>{
 const cfg=solidConfig(),src=await fixture(['4','8','0442','3C'],cfg),s=await inspect(src),t=inspectProfile(profile);
 assert.deepEqual(autoMap(s,t),{1:2,2:1,3:3,4:4,5:5,6:6});
 const r=await convert(src,profile,schema,{1:2,2:1,3:3,4:4,5:5,6:7});
 assert.deepEqual(r.mapping,{1:2,2:1,3:3,4:4,5:5,6:7});
 assert.equal(await new Zip(await r.blob.arrayBuffer()).text('3D/Objects/one.model'),mesh(['8','4','0882','4C']));
 assert.equal(r.config.filament_colour[6],cfg.filament_colour[5]);assert.equal(r.config.filament_colour[5],config.filament_colour[5]);
});
