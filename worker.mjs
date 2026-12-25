import {convert} from './converter.mjs';
self.onmessage=async ({data})=>{
  try{
    const {source,profile,schema,map,options}=data;
    const result=await convert(await source.arrayBuffer(),profile,schema,map,options,message=>self.postMessage({kind:'progress',message}));
    const {blob,stats,mapping,warnings,placement}=result;
    self.postMessage({kind:'done',blob,stats,mapping,warnings,placement});
  }catch(e){self.postMessage({kind:'error',message:e?.message??String(e)});}
};
