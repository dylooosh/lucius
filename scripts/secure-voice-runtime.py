"""Move public voice tooling out of the writable application data directory."""
import grp,os,pathlib,subprocess
if os.geteuid()!=0:raise SystemExit('root_operator_required')
old=pathlib.Path('/var/lib/lucius/voice-build');new=pathlib.Path('/opt/lucius-voice-build');group=grp.getgrnam('lucius').gr_gid
if not new.exists():
 if not old.is_dir() or old.is_symlink():raise SystemExit('unexpected_voice_runtime_source')
 old.rename(new)
elif old.exists() and not old.is_symlink():raise SystemExit('voice_runtime_destination_already_exists')
for parent,dirs,files in os.walk(new,followlinks=False):
 for path in [pathlib.Path(parent),*[pathlib.Path(parent)/name for name in dirs+files]]:
  if path.is_symlink():
   target=os.readlink(path)
   if target.startswith(str(old)+'/'):
    path.unlink();path.symlink_to(str(new)+target[len(str(old)):])
   resolved=path.resolve()
   if not any(resolved.is_relative_to(base) for base in [new,pathlib.Path('/usr/bin'),pathlib.Path('/usr/lib'),pathlib.Path('/lib'),pathlib.Path('/lib64')]):raise SystemExit('unexpected_voice_runtime_symlink')
   os.chown(path,0,group,follow_symlinks=False);continue
  mode=path.stat().st_mode;os.chown(path,0,group);os.chmod(path,0o750 if path.is_dir() or mode&0o111 else 0o640)
# Relocated console scripts must not execute Python through the old writable
# parent path. Do not modify binary executables or follow executable symlinks.
for path in (new/'venv/bin').iterdir():
 if not path.is_file() or path.is_symlink():continue
 raw=path.read_bytes()
 if b'\0' not in raw and str(old).encode() in raw:path.write_bytes(raw.replace(str(old).encode(),str(new).encode()))
if not old.exists():old.symlink_to(new,target_is_directory=True)
if not old.is_symlink() or old.resolve()!=new:raise SystemExit('invalid_compatibility_link')
print('root_owned_voice_runtime_secured')
