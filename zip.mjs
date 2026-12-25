// Minimal ZIP32 support for local 3MF archives. Uses native browser/Node deflate.
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', {fatal:true});
const LIMIT = 512 * 1024 * 1024;
const table = Uint32Array.from({length:256}, (_,i) => {
  for(let j=0;j<8;j++) i=(i&1)?(0xedb88320^(i>>>1)):(i>>>1);
  return i>>>0;
});
export function crc32(bytes) {
  let c=0xffffffff;
  for(const b of bytes)c=table[(c^b)&255]^(c>>>8);
  return (c^0xffffffff)>>>0;
}
function header(n) {const a=new Uint8Array(n);return [a,new DataView(a.buffer)];}
async function streamBytes(data, mode, max) {
  const stream = new Blob([data]).stream().pipeThrough(mode==='inflate'?new DecompressionStream('deflate-raw'):new CompressionStream('deflate-raw'));
  const reader=stream.getReader(), chunks=[];let size=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw Error('ZIP member exceeds safety limit');}chunks.push(value);}}
  finally {reader.releaseLock();}
  const out=new Uint8Array(size);let off=0;for(const c of chunks){out.set(c,off);off+=c.length;}return out;
}
function nameOK(name){return !!name&&!name.startsWith('/')&&!name.includes('\\')&&!name.includes('\0')&&!name.split('/').includes('..');}
export class Zip {
  constructor(data) {
    const a=data instanceof Uint8Array?data:new Uint8Array(data), v=new DataView(a.buffer,a.byteOffset,a.byteLength);
    if(a.length<22||a.length>LIMIT)throw Error('Invalid ZIP or archive exceeds 512 MiB');
    let end=a.length-22;while(end>=Math.max(0,a.length-65557)){if(v.getUint32(end,true)===0x06054b50&&end+22+v.getUint16(end+20,true)===a.length)break;end--;}
    if(end<Math.max(0,a.length-65557))throw Error('ZIP end directory not found');
    const count=v.getUint16(end+10,true), start=v.getUint32(end+16,true), size=v.getUint32(end+12,true);
    if(v.getUint16(end+4,true)||v.getUint16(end+6,true)||count===65535||start+size!==end||v.getUint16(end+8,true)!==count)throw Error('Multi-disk, ZIP64 or unusual ZIP unsupported');
    this.entries=new Map();let off=start,total=0;
    for(let i=0;i<count;i++){
      if(off+46>end||v.getUint32(off,true)!==0x02014b50)throw Error('Invalid ZIP central directory');
      const flag=v.getUint16(off+8,true), method=v.getUint16(off+10,true), crc=v.getUint32(off+16,true), cs=v.getUint32(off+20,true), us=v.getUint32(off+24,true), nl=v.getUint16(off+28,true), xl=v.getUint16(off+30,true), cl=v.getUint16(off+32,true), local=v.getUint32(off+42,true);
      if(off+46+nl+xl+cl>end||local+30>start||v.getUint32(local,true)!==0x04034b50||(flag&1)||![0,8].includes(method)||us>LIMIT||(total+=us)>LIMIT*2)throw Error('Unsupported, encrypted or oversized ZIP member');
      const name=dec.decode(a.subarray(off+46,off+46+nl)), dataOff=local+30+v.getUint16(local+26,true)+v.getUint16(local+28,true);
      if(!nameOK(name)||this.entries.has(name)||dataOff+cs>start||v.getUint16(local+8,true)!==method)throw Error('Invalid ZIP entry: '+name);
      if(!name.endsWith('/'))this.entries.set(name,{method,crc,size:us,data:a.subarray(dataOff,dataOff+cs)});
      off+=46+nl+xl+cl;
    }
    if(off!==end)throw Error('Invalid directory size');
  }
  names(){return [...this.entries.keys()];}
  has(name){return this.entries.has(name);}
  async read(name){
    const e=this.entries.get(name);if(!e)throw Error('Missing '+name);
    const bytes=e.method===0?e.data:await streamBytes(e.data,'inflate',e.size);
    if(bytes.length!==e.size||crc32(bytes)!==e.crc)throw Error('Corrupt ZIP entry: '+name);
    return bytes;
  }
  async text(name){return dec.decode(await this.read(name));}
  delete(name){this.entries.delete(name);}
  async set(name,value){
    if(!nameOK(name))throw Error('Invalid ZIP entry name');
    const bytes=typeof value==='string'?enc.encode(value):value;
    if(bytes.length>LIMIT)throw Error('ZIP member too large');
    const zipped=await streamBytes(bytes,'deflate',LIMIT);
    this.entries.set(name,{method:8,crc:crc32(bytes),size:bytes.length,data:zipped});
  }
  blob(){
    const local=[],central=[];let offset=0,cdSize=0;
    for(const [name,e] of this.entries){
      const n=enc.encode(name), [l,lv]=header(30), [c,cv]=header(46);
      if(n.length>65535||offset+e.data.length>0xffffffff)throw Error('ZIP32 limit exceeded');
      lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);lv.setUint16(8,e.method,true);lv.setUint16(12,33,true);lv.setUint32(14,e.crc,true);lv.setUint32(18,e.data.length,true);lv.setUint32(22,e.size,true);lv.setUint16(26,n.length,true);
      cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint16(10,e.method,true);cv.setUint16(14,33,true);cv.setUint32(16,e.crc,true);cv.setUint32(20,e.data.length,true);cv.setUint32(24,e.size,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);
      local.push(l,n,e.data);central.push(c,n);offset+=l.length+n.length+e.data.length;cdSize+=c.length+n.length;
    }
    if(this.entries.size>=65535||offset+cdSize>0xffffffff)throw Error('ZIP32 limit exceeded');
    const [end,v]=header(22);v.setUint32(0,0x06054b50,true);v.setUint16(8,this.entries.size,true);v.setUint16(10,this.entries.size,true);v.setUint32(12,cdSize,true);v.setUint32(16,offset,true);
    return new Blob([...local,...central,end],{type:'application/vnd.ms-package.3dmanufacturing-3dmodel+xml'});
  }
}
