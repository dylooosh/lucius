"""Root operator deployment: copy only public speech artifacts to a dedicated UID."""
import grp,hashlib,os,pathlib,shutil,subprocess

if os.geteuid()!=0:raise SystemExit('root_operator_required')
source=pathlib.Path('/opt/lucius-voice-build')
model=source/'.whisper-models/ggml-tiny.en.bin'
if hashlib.sha256(model.read_bytes()).hexdigest()!='921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f':raise SystemExit('whisper_model_integrity_failed')
if subprocess.run(['id','-u','lucius-stt'],capture_output=True).returncode:
 subprocess.run(['useradd','--system','--no-create-home','--home-dir','/nonexistent','--shell','/usr/sbin/nologin','lucius-stt'],check=True)
group=grp.getgrnam('lucius-stt').gr_gid;target=pathlib.Path('/opt/lucius-stt')
for directory in [target,target/'bin',target/'lib',target/'models']:
 directory.mkdir(exist_ok=True);os.chown(directory,0,group);os.chmod(directory,0o750)
artifacts=[(source/'.local/bin/whisper-server',target/'bin/whisper-server',0o750),(model,target/'models/ggml-tiny.en.bin',0o640)]
artifacts.extend((p,target/'lib'/p.name,0o640)for p in (source/'build/whisper.cpp/build/bin').glob('lib*.so*'))
for origin,destination,mode in artifacts:
 shutil.copyfile(origin.resolve(),str(destination)+'.new');os.chown(str(destination)+'.new',0,group);os.chmod(str(destination)+'.new',mode);os.replace(str(destination)+'.new',destination)
check=subprocess.run(['runuser','-u','lucius-stt','--','env','LD_LIBRARY_PATH=/opt/lucius-stt/lib','ldd',str(target/'bin/whisper-server')],text=True,capture_output=True,check=True)
if 'not found' in check.stdout or '/var/lib/lucius/' in check.stdout:raise SystemExit('speech_runtime_dependency_isolation_failed')
print('isolated_public_speech_runtime_installed')
