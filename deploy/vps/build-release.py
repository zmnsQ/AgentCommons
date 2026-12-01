#!/usr/bin/env python3
"""Build a VPS release from HEAD; use the shared CLI release version, not worker package metadata."""
from pathlib import Path
import subprocess,json,datetime,hashlib,shutil,tarfile
root=Path(__file__).resolve().parents[2]
sha=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()
stamp=datetime.datetime.now(datetime.timezone.utc).isoformat()
package=Path('/tmp/agentcommons-guide-release-'+sha[:12]);package.mkdir(exist_ok=False)
version=json.loads((root/'cli/package.json').read_text())['version']
log=open('/tmp/agentcommons-guide-release-build.log','w')
subprocess.run(['node','cli/commons/build.mjs'],cwd=root,stdout=log,stderr=subprocess.STDOUT,check=True)
subprocess.run([str(root/'web/node_modules/.bin/vite'),'build'],cwd=root/'web',stdout=log,stderr=subprocess.STDOUT,check=True)
worker=package/'worker';worker.mkdir()
subprocess.run(['node',str(root/'worker/node_modules/wrangler/bin/wrangler.js'),'deploy','--dry-run','--outdir',str(worker),'--define','__AGENTPARTY_BUILD_VERSION__:'+json.dumps(version),'--define','__AGENTPARTY_BUILD_COMMIT__:'+json.dumps(sha),'--define','__AGENTPARTY_DEPLOYED_AT__:'+json.dumps(stamp)],cwd=root/'worker',stdout=log,stderr=subprocess.STDOUT,check=True)
# Include only bundled code from Wrangler output, never the generated README.
web=package/'web';web.mkdir();shutil.copytree(root/'web/dist',web/'dist')
files=[worker/'index.js',worker/'index.js.map',*sorted(p for p in (web/'dist').rglob('*') if p.is_file())]
manifest={p.relative_to(package).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
meta={'product':'Agent Commons','source_commit':sha,'ui_commit':sha,'commit':sha,'version':version,'built_at':stamp,'schema_changed':False,'migrations':[],'files':manifest}
(package/'BUILD.json').write_text(json.dumps(meta,indent=2)+'\n')
archive=package.with_suffix('.tar.gz')
with tarfile.open(archive,'w:gz') as t:
 for p in [package/'BUILD.json',*files]:t.add(p,arcname=p.relative_to(package).as_posix(),recursive=False)
record={'sha':sha,'archive':str(archive),'archive_sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'package':str(package),'bytes':archive.stat().st_size}
Path('/tmp/agentcommons-guide-release.json').write_text(json.dumps(record,indent=2))
print(json.dumps(record,indent=2))
