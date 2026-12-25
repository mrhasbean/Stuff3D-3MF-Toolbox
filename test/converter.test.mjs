import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {inspect,inspectProfile,autoMap,configure,convert,decodePaint,encodePaint} from '../converter.mjs';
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
function emptyZip(){const a=new Uint8Array(22);new DataView(a.buffer).setUint32(0,0x06054b50,true);return new Zip(a);}
const root='<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><metadata name="Application">BambuStudio-test</metadata><resources><object id="2" type="model"><components><component p:path="/3D/Objects/one.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object></resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 100 0"/></build></model>';
const settings='<config><object id="2"><metadata key="extruder" value="1"/><part id="1" subtype="normal_part"><metadata key="extruder" value="1"/></part></object><plate><metadata key="plater_id" value="1"/></plate><assemble/></config>';
const mesh=(paint=['3C','3C','3C','3C'])=>'<model unit="millimeter"><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices><triangles>'+[[0,2,1],[0,1,3],[1,2,3],[2,0,3]].map((v,i)=>'<triangle v1="'+v[0]+'" v2="'+v[1]+'" v3="'+v[2]+'" paint_seam="4"'+(paint[i]?' paint_color="'+paint[i]+'"':'')+'/>').join('')+'</triangles></mesh></object></resources></model>';
async function fixture(paint,cfg=sourceConfig){const z=emptyZip();await z.set('3D/3dmodel.model',root);await z.set('3D/Objects/one.model',mesh(paint));await z.set('Metadata/model_settings.config',settings);await z.set('Metadata/project_settings.config',JSON.stringify(cfg));await z.set('Metadata/plate_1.gcode','OLD GCODE');return z.blob().arrayBuffer();}
test('paint codec whole-face states only',()=>{for(let i=0;i<=17;i++)assert.equal(decodePaint(encodePaint(i)),i);assert.equal(decodePaint('0442'),null);assert.equal(decodePaint('3C'),6);});
test('map, resize variants and retain gradient semantics',async()=>{
 const src=await fixture(),s=await inspect(src),t=inspectProfile(profile),m=autoMap(s,t);
 assert.deepEqual(m,{1:2,2:1,3:3,4:4,5:5});
 const r=configure(sourceConfig,profile,schema,m),d=r.config;
 assert.equal(d.filament_colour.length,8);assert.equal(d.filament_mixed_components[7],'4,5');assert.equal(d.filament_mixed_gradient_per_part[7],'1');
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
 assert.equal(await out.text('3D/Objects/one.model'),mesh(['8','4','5C','5C']));
});
test('complex paint refuses unsafe slot remapping',async()=>{
 const src=await fixture(['0442','3C','3C','3C']);await assert.rejects(()=>convert(src,profile,schema,{1:2,2:1,3:3,4:4,5:5}),/Subdivided/);
});
test('incomplete mapping and duplicate destinations rejected',async()=>{
 const src=await fixture();await assert.rejects(()=>convert(src,profile,schema,{1:2}),/Choose a destination/);
 await assert.rejects(()=>convert(src,profile,schema,{1:2,2:2,3:3,4:4,5:5}),/different destination tools/);
});
