"""Run trusted migrations and runtime grants through the existing local DB administrator."""
from pathlib import Path
import argparse,os,re,subprocess

if os.geteuid()!=0:raise SystemExit('root_database_operator_required')
parser=argparse.ArgumentParser();parser.add_argument('--database',default='lucius');args=parser.parse_args()
if not re.fullmatch(r'lucius(?:_[a-z0-9_]+)?',args.database):raise SystemExit('invalid_lucius_database')
root=Path(__file__).resolve().parents[1]
parts=['BEGIN;',"SET LOCAL lock_timeout='10s';", "SET LOCAL statement_timeout='60s';",'SELECT pg_advisory_xact_lock(74219021);','CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now());']
for file in sorted((root/'migrations').iterdir()):
 if not re.fullmatch(r'\d{3}_[a-z_]+\.sql',file.name):continue
 version=file.name[:3]
 parts.extend([f"SELECT NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version='{version}') AS apply_{version} \\gset",f'\\if :apply_{version}',file.read_text(),f"INSERT INTO schema_migrations(version) VALUES('{version}');",'\\endif'])
hardening=(root/'scripts/harden-database.sql').read_text();assert hardening.count('\nBEGIN;\n')==1 and hardening.endswith('COMMIT;\n')
parts.extend([hardening.replace('\nBEGIN;\n','\n',1).removesuffix('COMMIT;\n'),'COMMIT;'])
result=subprocess.run(['/usr/sbin/runuser','-u','postgres','--','/usr/bin/psql','-X','-q','-v','ON_ERROR_STOP=1','-d',args.database],input='\n'.join(parts)+'\n',text=True,capture_output=True)
if result.returncode:
 codes=['unexpected_table_review_required','unexpected_app_database','unsafe_migration_owner','privileged_database_operator_required']
 raise SystemExit(next((code for code in codes if code in result.stderr),'database_migration_or_privilege_validation_failed'))
print('database_migrations_and_runtime_grants_verified')
