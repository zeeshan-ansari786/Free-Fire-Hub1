import fs from 'node:fs'; import path from 'node:path';
const routes=[];
for(const file of fs.readdirSync('artifacts/api-server/src/routes').filter(f=>f.endsWith('.ts'))){
 const text=fs.readFileSync(path.join('artifacts/api-server/src/routes',file),'utf8');
 for(const m of text.matchAll(/router\.(get|post|put|patch|delete)\("([^"]+)"/g)) routes.push([m[1],m[2].replace(/:([A-Za-z]+)/g,'{$1}')]);
}
const spec=fs.readFileSync('lib/api-spec/openapi.yaml','utf8'); const paths={}; let cur=null;
for(const line of spec.split('\n')){
 const p=line.match(/^  (\/[^:]+):/); if(p){cur=p[1];paths[cur]=new Set();}
 const m=line.match(/^    (get|post|put|patch|delete):/); if(m&&cur)paths[cur].add(m[1]);
}
const missing=routes.filter(([m,p])=>!paths[p]?.has(m));
console.log(`OpenAPI route inventory: ${routes.length} Express operations, ${Object.keys(paths).length} spec paths, ${missing.length} missing`);
for(const [m,p] of missing) console.log(`missing ${m.toUpperCase()} ${p}`);
process.exit(missing.length?1:0);
