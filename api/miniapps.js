const L = require('./_lib');
const { put } = require('@vercel/blob');
const yauzl = require('yauzl');
const crypto = require('crypto');

const MAX_UPLOAD = 4 * 1024 * 1024;
const MAX_FILES = 100;
const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;

function safePath(name) {
  const p = String(name || '').replace(/\\/g, '/');
  if (!p || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return false;
  const parts = p.split('/');
  return parts.every(x => x && x !== '.' && x !== '..' && !x.includes('\0'));
}
function contentType(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return ({
    html:'text/html; charset=utf-8', htm:'text/html; charset=utf-8',
    css:'text/css; charset=utf-8', js:'text/javascript; charset=utf-8',
    mjs:'text/javascript; charset=utf-8', json:'application/json; charset=utf-8',
    svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg',
    gif:'image/gif', webp:'image/webp', ico:'image/x-icon',
    woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', otf:'font/otf',
    mp4:'video/mp4', webm:'video/webm', mp3:'audio/mpeg', pdf:'application/pdf',
    txt:'text/plain; charset=utf-8', xml:'application/xml'
  })[ext] || 'application/octet-stream';
}
async function readLimited(req) {
  const chunks=[]; let size=0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_UPLOAD) throw new Error('Upload exceeds the 4 MB limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function unzip(buffer) {
  return new Promise((resolve,reject)=>{
    yauzl.fromBuffer(buffer,{lazyEntries:true,validateEntrySizes:true},(err,zip)=>{
      if(err)return reject(new Error('Could not open ZIP file.'));
      const files=[];let total=0,failed=false;
      const finish=e=>{if(failed)return;failed=true;try{zip.close()}catch{};e?reject(e):resolve(files)};
      zip.on('error',()=>finish(new Error('ZIP archive is damaged or invalid.')));
      zip.on('end',()=>finish(null));
      zip.on('entry',entry=>{
        if(entry.fileName.endsWith('/')){zip.readEntry();return;}
        if(!safePath(entry.fileName)){finish(new Error('ZIP contains an unsafe file path.'));return;}
        if(entry.fileName.startsWith('__MACOSX/')||entry.fileName.endsWith('/.DS_Store')||entry.fileName==='.DS_Store'){zip.readEntry();return;}
        const mode=(entry.externalFileAttributes>>>16)&0o170000;
        if(mode===0o120000){finish(new Error('ZIP symbolic links are not supported.'));return;}
        if(files.length>=MAX_FILES){finish(new Error('ZIP contains too many files (maximum 100).'));return;}
        if(entry.uncompressedSize>MAX_FILE){finish(new Error('A ZIP file is larger than 5 MB.'));return;}
        total+=entry.uncompressedSize;
        if(total>MAX_TOTAL){finish(new Error('Uncompressed ZIP size exceeds 20 MB.'));return;}
        zip.openReadStream(entry,(e,stream)=>{
          if(e)return finish(new Error('Could not read a file from the ZIP.'));
          const chunks=[];let size=0;
          stream.on('data',chunk=>{size+=chunk.length;if(size>MAX_FILE||size>entry.uncompressedSize){stream.destroy(new Error('ZIP entry exceeded its declared size.'));return;}chunks.push(chunk)});
          stream.on('error',()=>finish(new Error('Could not extract ZIP file safely.')));
          stream.on('end',()=>{files.push({name:entry.fileName,data:Buffer.concat(chunks)});zip.readEntry()});
        });
      });
      zip.readEntry();
    });
  });
}
function trimRoot(files) {
  if(files.some(f=>f.name.toLowerCase()==='index.html'))return files;
  const roots=new Set(files.map(f=>f.name.split('/')[0]));
  if(roots.size===1){
    const root=[...roots][0]+'/';
    const trimmed=files.map(f=>({...f,name:f.name.slice(root.length)}));
    if(trimmed.some(f=>f.name.toLowerCase()==='index.html'))return trimmed;
  }
  return files;
}
module.exports = async (req,res) => {
  L.cors(res);
  if(req.method==='OPTIONS')return L.send(res,204,'');
  if(req.method!=='POST')return L.send(res,405,{ok:false,error:'POST only'});
  try{
    const me=L.authFrom(req,{});
    if(!me)return L.send(res,401,{ok:false,error:'Please verify with Telegram again.'});
    const botId=String((req.query&&req.query.bot)||'').trim();
    if(!botId)return L.send(res,400,{ok:false,error:'Select a bot first.'});
    const bot=await L.resolveBot(me.uid,botId);
    const fileName=decodeURIComponent(String(req.headers['x-file-name']||'upload.html')).split(/[\\/]/).pop();
    const buffer=await readLimited(req);
    if(!buffer.length)return L.send(res,400,{ok:false,error:'The selected file is empty.'});
    let files;
    if(/\.zip$/i.test(fileName)){
      files=trimRoot(await unzip(buffer));
    }else if(/\.html?$/i.test(fileName)){
      files=[{name:'index.html',data:buffer}];
    }else return L.send(res,400,{ok:false,error:'Only HTML and ZIP files are supported.'});
    if(files.length>MAX_FILES)return L.send(res,400,{ok:false,error:'ZIP contains too many files.'});
    if(!files.some(f=>f.name.toLowerCase()==='index.html'))return L.send(res,400,{ok:false,error:'ZIP must contain index.html at its root (or inside one top-level folder).'});
    const seen=new Set();
    for(const f of files){
      if(!safePath(f.name))return L.send(res,400,{ok:false,error:'ZIP contains an unsafe file path.'});
      const key=f.name.toLowerCase();
      if(seen.has(key))return L.send(res,400,{ok:false,error:'ZIP contains duplicate file paths.'});
      seen.add(key);
    }
    const slug=crypto.randomBytes(7).toString('hex');
    const prefix='miniapps/'+me.uid+'/'+bot.id+'/'+slug+'/';
    const uploaded=[];
    for(let i=0;i<files.length;i+=4){
      const batch=files.slice(i,i+4);
      const result=await Promise.all(batch.map(f=>put(prefix+f.name,f.data,{
        access:'public',addRandomSuffix:false,contentType:contentType(f.name),cacheControlMaxAge:60
      })));
      uploaded.push(...result);
    }
    const index=uploaded.find(x=>x.pathname.toLowerCase()===prefix+'index.html');
    if(!index)throw new Error('Mini App index.html could not be published.');
    // Public Blob intentionally serves HTML as an attachment. Serve the site through
    // our own Vercel Function so index.html is rendered inline and relative assets work.
    const appUrl='https://botfactorytelegram.vercel.app/miniapp/'+encodeURIComponent(me.uid)+'/'+encodeURIComponent(bot.id)+'/'+slug+'/index.html';
    const menu = await L.tbc("set_miniapp", me.uid, { bid: bot.id, url: appUrl });
    if (!menu || menu.configured !== true) throw new Error("Files were uploaded, but the selected bot could not save its Mini App URL.");
    return L.send(res,200,{ok:true,url:appUrl,slug,bot:'@'+bot.username,files:uploaded.length,menuConfigured:true,menuText:"Open"});
  }catch(e){
    console.error('[BotFactory Mini App publish]',e);
    return L.send(res,400,{ok:false,error:String(e&&e.message||e).slice(0,240)});
  }
};
module.exports.config={api:{bodyParser:false}};
