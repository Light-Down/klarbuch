// @ts-nocheck
import { inflateRawSync, crc32 as nativeCrc } from 'node:zlib';

const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc(bytes){if(typeof nativeCrc==='function')return nativeCrc(bytes)>>>0;let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
export function readZip(input,limit=512*1024*1024) {
  const b=Buffer.from(input),result=new Map();let end=-1;
  if(b.length<22||b.length>limit)throw Error('Die ZIP-Datei ist leer oder zu groß (maximal 512 MB).');
  for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--) if(b.readUInt32LE(i)===0x06054b50&&i+22+b.readUInt16LE(i+20)===b.length){end=i;break;}
  if(end<0||b.readUInt16LE(end+4)||b.readUInt16LE(end+6))throw Error('Ungültiges ZIP-Archiv.');
  const count=b.readUInt16LE(end+10);let pos=b.readUInt32LE(end+16),total=0;
  if(count===65535||pos+b.readUInt32LE(end+12)!==end||count!==b.readUInt16LE(end+8))throw Error('ZIP64 oder geteilte Archive werden nicht unterstützt.');
  for(let i=0;i<count;i++) {
    if(pos+46>end||b.readUInt32LE(pos)!==0x02014b50)throw Error('Beschädigtes ZIP-Verzeichnis.');
    const flags=b.readUInt16LE(pos+8),method=b.readUInt16LE(pos+10),expected=b.readUInt32LE(pos+16),size=b.readUInt32LE(pos+20),rawSize=b.readUInt32LE(pos+24),nl=b.readUInt16LE(pos+28),el=b.readUInt16LE(pos+30),cl=b.readUInt16LE(pos+32),offset=b.readUInt32LE(pos+42);
    if(pos+46+nl+el+cl>end||flags&1||![0,8].includes(method))throw Error('Nicht unterstütztes ZIP-Format.');
    const name=b.subarray(pos+46,pos+46+nl).toString('utf8');pos+=46+nl+el+cl;
    if(!name||name.startsWith('/')||name.includes('\\')||name.includes('\0')||name.split('/').some(p=>p==='..'||p==='.')||result.has(name))throw Error('Unsicherer oder doppelter ZIP-Pfad.');
    if((b.readUInt32LE(pos-46-nl-el-cl+38)>>>16&0xf000)===0xa000)throw Error('Links in Sicherungen sind nicht erlaubt.');
    total+=rawSize;if(total>limit||rawSize>200*1024*1024)throw Error('Entpackte Sicherung zu groß.');
    if(offset+30>end||b.readUInt32LE(offset)!==0x04034b50)throw Error('Beschädigter ZIP-Eintrag.');
    const localNl=b.readUInt16LE(offset+26),start=offset+30+localNl+b.readUInt16LE(offset+28);
    if(start+size>end||b.subarray(offset+30,offset+30+localNl).toString('utf8')!==name)throw Error('Widersprüchlicher ZIP-Eintrag.');
    const compressed=b.subarray(start,start+size),bytes=method===0?Buffer.from(compressed):inflateRawSync(compressed,{maxOutputLength:Math.max(1,rawSize)});
    if(bytes.length!==rawSize||crc(bytes)!==expected)throw Error('Prüfsumme der ZIP-Datei stimmt nicht.');
    if(!name.endsWith('/'))result.set(name,bytes);
  }
  if(pos!==end)throw Error('Unvollständiges ZIP-Verzeichnis.');
  return result;
}
