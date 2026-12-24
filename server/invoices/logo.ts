// @ts-nocheck
// Markenlogos klein halten: Das Logo steht in jedem Markenprofil, in jedem Rechnungsentwurf
// (brandSnapshot) und damit auch in jedem Protokolleintrag. Angezeigt wird es höchstens
// ~220 px breit und 70 px hoch; 600 px Breite reichen auch für einen scharfen Druck.
// Ohne Zusatzpakete: PNG lesen (8 Bit, ohne Interlace), flächengemittelt verkleinern,
// auf höchstens 256 Farben (mit Transparenz) reduzieren und als PNG mit Palette schreiben.
import zlib from 'node:zlib';

export const LOGO_MAX_WIDTH=600,LOGO_MAX_HEIGHT=300,LOGO_TARGET_BYTES=40000;
const SIGNATURE=Buffer.from([137,80,78,71,13,10,26,10]);
const CRC=new Int32Array(256).map((_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c;});
const crc32=buf=>{let c=-1;for(const b of buf)c=CRC[(c^b)&255]^(c>>>8);return (c^-1)>>>0;};

export function decodePng(bytes){
  if(!bytes.subarray(0,8).equals(SIGNATURE))throw Error('Kein PNG.');
  let pos=8,ihdr=null,palette=null,trns=null;const idat=[];
  while(pos<bytes.length){
    const len=bytes.readUInt32BE(pos),type=bytes.toString('latin1',pos+4,pos+8),data=bytes.subarray(pos+8,pos+8+len);pos+=12+len;
    if(type==='IHDR')ihdr={width:data.readUInt32BE(0),height:data.readUInt32BE(4),depth:data[8],color:data[9],interlace:data[12]};
    else if(type==='PLTE')palette=data;else if(type==='tRNS')trns=data;else if(type==='IDAT')idat.push(data);else if(type==='IEND')break;
  }
  if(!ihdr||ihdr.depth!==8||ihdr.interlace!==0||![0,2,3,4,6].includes(ihdr.color))throw Error('PNG-Format wird nicht unterstützt.');
  const {width,height,color}=ihdr,channels={0:1,2:3,3:1,4:2,6:4}[color],stride=width*channels;
  if(width*height>40e6)throw Error('Logo ist zu groß.');
  const raw=zlib.inflateSync(Buffer.concat(idat)),pixels=Buffer.alloc(stride*height);
  for(let y=0;y<height;y++){
    const filter=raw[y*(stride+1)],line=raw.subarray(y*(stride+1)+1,(y+1)*(stride+1)),out=pixels.subarray(y*stride,(y+1)*stride),prev=y?pixels.subarray((y-1)*stride,y*stride):null;
    for(let i=0;i<stride;i++){
      const a=i>=channels?out[i-channels]:0,b=prev?prev[i]:0,c=prev&&i>=channels?prev[i-channels]:0;let v=line[i];
      if(filter===1)v+=a;else if(filter===2)v+=b;else if(filter===3)v+=(a+b)>>1;else if(filter===4){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);v+=pa<=pb&&pa<=pc?a:pb<=pc?b:c;}else if(filter!==0)throw Error('Ungültiges PNG.');
      out[i]=v&255;
    }
  }
  const rgba=Buffer.alloc(width*height*4);
  for(let i=0;i<width*height;i++){
    let r,g,b,a=255;
    if(color===6){[r,g,b,a]=pixels.subarray(i*4,i*4+4);}
    else if(color===2){[r,g,b]=pixels.subarray(i*3,i*3+3);if(trns&&trns.length>=6&&r===trns[1]&&g===trns[3]&&b===trns[5])a=0;}
    else if(color===0){r=g=b=pixels[i];if(trns&&trns.length>=2&&r===trns[1])a=0;}
    else if(color===4){r=g=b=pixels[i*2];a=pixels[i*2+1];}
    else{const k=pixels[i];if(!palette||k*3+2>=palette.length)throw Error('Ungültiges PNG.');r=palette[k*3];g=palette[k*3+1];b=palette[k*3+2];a=trns&&k<trns.length?trns[k]:255;}
    rgba[i*4]=r;rgba[i*4+1]=g;rgba[i*4+2]=b;rgba[i*4+3]=a;
  }
  return {width,height,rgba};
}

// Flächenmittel mit vormultipliziertem Alpha (keine dunklen Säume an Kanten).
export function resize({width,height,rgba},w,h){
  if(w===width&&h===height)return {width,height,rgba};
  const out=Buffer.alloc(w*h*4),sx=width/w,sy=height/h;
  for(let y=0;y<h;y++){const y0=y*sy,y1=y0+sy;
    for(let x=0;x<w;x++){const x0=x*sx,x1=x0+sx;let R=0,G=0,B=0,A=0,W=0;
      for(let yy=Math.floor(y0);yy<Math.min(height,Math.ceil(y1));yy++){const wy=Math.min(y1,yy+1)-Math.max(y0,yy);
        for(let xx=Math.floor(x0);xx<Math.min(width,Math.ceil(x1));xx++){const wt=wy*(Math.min(x1,xx+1)-Math.max(x0,xx)),i=(yy*width+xx)*4,a=rgba[i+3]*wt;R+=rgba[i]*a;G+=rgba[i+1]*a;B+=rgba[i+2]*a;A+=a;W+=wt;}}
      const o=(y*w+x)*4;if(A>0){out[o]=Math.round(R/A);out[o+1]=Math.round(G/A);out[o+2]=Math.round(B/A);}out[o+3]=Math.round(A/W);
    }}
  return {width:w,height:h,rgba:out};
}

// Median-Cut auf RGBA, gewichtet nach Häufigkeit; Logos bestehen aus wenigen Flächenfarben plus Kantenglättung.
export function quantize({width,height,rgba},max=256){
  const counts=new Map();
  for(let i=0;i<rgba.length;i+=4){const a=rgba[i+3],key=a===0?0:((rgba[i]<<24)|(rgba[i+1]<<16)|(rgba[i+2]<<8)|a)>>>0;counts.set(key,(counts.get(key)||0)+1);}
  const colors=[...counts].map(([k,n])=>({c:[k>>>24,(k>>>16)&255,(k>>>8)&255,k&255],n}));
  let boxes=[colors];
  while(boxes.length<max){
    let best=-1,bestRange=0,bestCh=0;
    boxes.forEach((box,i)=>{if(box.length<2)return;for(let ch=0;ch<4;ch++){let lo=255,hi=0;for(const x of box){lo=Math.min(lo,x.c[ch]);hi=Math.max(hi,x.c[ch]);}const range=(hi-lo)*Math.log2(1+box.reduce((s,x)=>s+x.n,0));if(range>bestRange){bestRange=range;best=i;bestCh=ch;}}});
    if(best<0)break;
    const box=boxes[best].sort((a,b)=>a.c[bestCh]-b.c[bestCh]),total=box.reduce((s,x)=>s+x.n,0);let acc=0,cut=1;
    for(let i=0;i<box.length-1;i++){acc+=box[i].n;if(acc>=total/2){cut=i+1;break;}}
    boxes.splice(best,1,box.slice(0,cut),box.slice(cut));
  }
  const palette=boxes.map(box=>{const n=box.reduce((s,x)=>s+x.n,0);return [0,1,2,3].map(ch=>Math.round(box.reduce((s,x)=>s+x.c[ch]*x.n,0)/n));});
  // Transparente Farben zuerst, damit tRNS kurz bleibt.
  palette.sort((a,b)=>(a[3]===255)-(b[3]===255));
  const lookup=new Map(),indices=Buffer.alloc(width*height);
  for(let i=0;i<width*height;i++){
    const o=i*4,a=rgba[o+3],key=a===0?0:((rgba[o]<<24)|(rgba[o+1]<<16)|(rgba[o+2]<<8)|a)>>>0;let k=lookup.get(key);
    if(k===undefined){const c=a===0?[0,0,0,0]:[rgba[o],rgba[o+1],rgba[o+2],a];let d=Infinity;palette.forEach((p,j)=>{const e=(p[0]-c[0])**2+(p[1]-c[1])**2+(p[2]-c[2])**2+2*(p[3]-c[3])**2;if(e<d){d=e;k=j;}});lookup.set(key,k);}
    indices[i]=k;
  }
  return {width,height,palette,indices};
}

function chunk(type,data){const head=Buffer.alloc(8);head.writeUInt32BE(data.length,0);head.write(type,4,'latin1');const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4),data])));return Buffer.concat([head,data,crc]);}
export function encodeIndexed({width,height,palette,indices}){
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=3;
  const raw=Buffer.alloc((width+1)*height);for(let y=0;y<height;y++)indices.copy(raw,y*(width+1)+1,y*width,(y+1)*width);
  const plte=Buffer.from(palette.flatMap(p=>p.slice(0,3))),alpha=palette.findLastIndex(p=>p[3]!==255)+1;
  return Buffer.concat([SIGNATURE,chunk('IHDR',ihdr),chunk('PLTE',plte),...(alpha?[chunk('tRNS',Buffer.from(palette.slice(0,alpha).map(p=>p[3])))]:[]),chunk('IDAT',zlib.deflateSync(raw,{level:9,memLevel:9})),chunk('IEND',Buffer.alloc(0))]);
}

// Gibt eine kleinere data:-URL zurück oder die ursprüngliche, wenn sie schon klein genug ist
// oder nicht sicher verarbeitet werden kann (JPEG, 16-Bit-PNG). Das Format bleibt data:image/png.
export function shrinkLogo(dataUrl,{maxWidth=LOGO_MAX_WIDTH,maxHeight=LOGO_MAX_HEIGHT,targetBytes=LOGO_TARGET_BYTES}={}){
  if(typeof dataUrl!=='string'||!dataUrl.startsWith('data:image/png;base64,'))return dataUrl;
  const bytes=Buffer.from(dataUrl.slice(22),'base64');let image;
  try{image=decodePng(bytes);}catch{return dataUrl;}
  const scale=Math.min(1,maxWidth/image.width,maxHeight/image.height);
  if(scale===1&&bytes.length<=targetBytes)return dataUrl;
  const w=Math.max(1,Math.round(image.width*scale)),h=Math.max(1,Math.round(image.height*scale));
  const out=encodeIndexed(quantize(resize(image,w,h)));
  return out.length<bytes.length?'data:image/png;base64,'+out.toString('base64'):dataUrl;
}
export function logoInfo(dataUrl){if(typeof dataUrl!=='string'||!dataUrl.startsWith('data:image/'))return null;const b=Buffer.from(dataUrl.split(',')[1]||'','base64');const png=b.subarray(0,8).equals(SIGNATURE);return {bytes:b.length,width:png?b.readUInt32BE(16):null,height:png?b.readUInt32BE(20):null};}

// Einmalige Umstellung bestehender Daten (idempotent, läuft beim Start): Markenprofile und offene ENTWÜRFE
// bekommen das verkleinerte Logo. Ausgestellte Rechnungen (number gesetzt) und alte Protokolleinträge bleiben
// unverändert (Unveränderbarkeit, Identitäts-Hash der Rechnungsoriginale). Protokolliert wird nur eine kurze Notiz.
export function migrateStoredLogos(store){
  const db=store.sqlite,now=()=>new Date().toISOString(),changed=[];
  const audit=(entity,id,value)=>db.prepare('INSERT INTO audit_events (id,entity,entity_id,action,before_json,after_json,reason,created) VALUES (?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),entity,id,'shrink_logo',null,JSON.stringify(value),'Logo verkleinert (gleiches Bild, kleinere Datei)',now());
  const replaced=new Map();
  db.exec('BEGIN');
  try{
    for(const row of db.prepare("SELECT key,value FROM settings WHERE key LIKE 'delivery/profile/%'").all()){
      const p=JSON.parse(row.value);if(!p.logo)continue;const small=shrinkLogo(p.logo);if(small===p.logo)continue;
      replaced.set(p.logo,small);db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify({...p,logo:small}),row.key);
      const info={profile:p.id,before:logoInfo(p.logo),after:logoInfo(small)};audit('brand_profile',p.id,info);changed.push(info);
    }
    for(const row of db.prepare('SELECT id,data,version FROM invoices WHERE number IS NULL').all()){
      const d=JSON.parse(row.data),old=d.brandSnapshot?.logo;if(!old)continue;
      const small=replaced.get(old)||shrinkLogo(old);if(small===old)continue;
      d.brandSnapshot={...d.brandSnapshot,logo:small};
      if(db.prepare('UPDATE invoices SET data=?,version=version+1 WHERE id=? AND version=? AND number IS NULL').run(JSON.stringify(d),row.id,row.version).changes!==1)continue;
      const info={invoice:row.id,before:logoInfo(old),after:logoInfo(small)};audit('invoice',row.id,info);changed.push(info);
    }
    db.exec('COMMIT');
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
  return changed;
}
