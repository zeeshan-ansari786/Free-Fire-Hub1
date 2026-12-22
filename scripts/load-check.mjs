// Warm local load check. Usage: BASE_URL=http://127.0.0.1:18082 node scripts/load-check.mjs
const base=process.env.BASE_URL||'http://127.0.0.1:18082';
const paths=['/api/healthz','/api/tournaments','/api/leaderboard/global','/api/payment-config'];
for(const p of paths) await fetch(base+p);
const times=[]; let ok=0; const total=300; const start=Date.now();
for(let batch=0;batch<total/20;batch++){
 await Promise.all(Array.from({length:20},async(_,i)=>{const t=Date.now();const r=await fetch(base+paths[(batch*20+i)%paths.length]);await r.text();times.push(Date.now()-t);if(r.ok)ok++;}));
}
times.sort((a,b)=>a-b); const pct=q=>times[Math.min(times.length-1,Math.floor(times.length*q))];
console.log(JSON.stringify({total,ok,seconds:(Date.now()-start)/1000,rps:Math.round(total/((Date.now()-start)/1000)),p50:pct(.5),p95:pct(.95),p99:pct(.99)},null,2));
