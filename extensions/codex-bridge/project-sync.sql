BEGIN;
SET ROLE lucius_owner;
ALTER TABLE codex_bridge.routes ADD COLUMN IF NOT EXISTS activity timestamptz, ADD COLUMN IF NOT EXISTS primary_chat boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION codex_bridge.exchange(e jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,codex_bridge,pg_temp AS $$
DECLARE op text:=e->>'op'; r record; output jsonb:='[]'; own text; title text; notice text; duplicate boolean;
BEGIN
 IF jsonb_typeof(e)<>'object' OR length(e::text)>8192 THEN RAISE EXCEPTION 'invalid_request'; END IF;
 IF op='event' AND e->>'kind'='result' THEN
  IF jsonb_typeof(e->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'route') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'command') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'createdAt') IS DISTINCT FROM 'number' OR EXISTS(SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('op','id','route','kind','project','createdAt','command','text')) OR NOT(e ?& ARRAY['id','route','kind','project','createdAt','command','text']) OR jsonb_typeof(e->'text') IS DISTINCT FROM 'string' OR length(e->>'text') NOT BETWEEN 1 AND 5500 OR (e->>'id') !~ '^[a-f0-9]{64}$' OR (e->>'route') !~ '^[A-F0-9]{8}$' OR abs(extract(epoch from now())-(e->>'createdAt')::numeric)>960 THEN RAISE EXCEPTION 'invalid_result'; END IF;
  SELECT c.*,t.title,t.project INTO r FROM commands c JOIN routes t ON t.code=c.code WHERE c.id=e->>'command' AND c.code=e->>'route' AND c.state='done' AND c.created_at>now()-interval '24 hours';
  IF NOT FOUND THEN RAISE EXCEPTION 'unbound_result'; END IF;
  INSERT INTO results(command_id,event_id) VALUES(r.id,e->>'id') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('accepted',true,'duplicate',true); END IF;
  SELECT id INTO STRICT own FROM public.owners;
  notice:='Codex — '||COALESCE(r.title,r.project)||E':\n'||(e->>'text');
  INSERT INTO public.outbox(owner_id,id,key,channel,payload) VALUES(own,gen_random_uuid()::text,'operational:codex-result:'||r.id,'text',jsonb_build_object('bubbles',to_jsonb(regexp_split_to_array(notice,E'\n[[:space:]]*\n')),'operational',true,'codexAttention',jsonb_build_object('kind',CASE WHEN position('?' IN e->>'text')>0 THEN 'question' ELSE 'result' END,'route',r.code,'command',r.id)));
  RETURN jsonb_build_object('accepted',true);
 END IF;
 IF op='event' AND e->>'kind'='register' AND e ? 'activity' THEN
  IF jsonb_typeof(e->'activity') IS DISTINCT FROM 'number' OR (e->>'activity')::numeric NOT BETWEEN 0 AND extract(epoch FROM now())+300 OR jsonb_typeof(e->'primaryChat') IS DISTINCT FROM 'boolean' OR jsonb_typeof(e->'title') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'description') IS DISTINCT FROM 'string' OR length(e->>'title')>200 OR length(e->>'description')>600 THEN RAISE EXCEPTION 'invalid_metadata'; END IF;
  PERFORM codex_bridge.exchange(e-ARRAY['activity','primaryChat','title','description']);
  UPDATE routes SET title=nullif(e->>'title',''),description=nullif(e->>'description',''),activity=to_timestamp((e->>'activity')::numeric),primary_chat=(e->>'primaryChat')::boolean WHERE code=e->>'route';
  RETURN jsonb_build_object('accepted',true);
 END IF;
 IF op='event' THEN
  IF jsonb_typeof(e->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'route') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'kind') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'project') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'createdAt') IS DISTINCT FROM 'number' OR EXISTS(SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('op','id','route','kind','project','createdAt','text')) OR (e->>'id') !~ '^[a-f0-9]{64}$' OR (e->>'route') !~ '^[A-F0-9]{8}$' OR (e->>'kind') NOT IN ('approval','question','register','test') OR (e->>'project') !~ '^[[:alnum:] ._-]{1,80}$' OR abs(extract(epoch from now())-(e->>'createdAt')::numeric)>960 OR NOT(e ?& ARRAY['id','route','kind','project','createdAt']) THEN RAISE EXCEPTION 'invalid_event'; END IF;
  PERFORM pg_advisory_xact_lock(719349);
  SELECT id INTO STRICT own FROM public.owners;
  IF e ? 'text' AND (e->>'kind'<>'question' OR jsonb_typeof(e->'text') IS DISTINCT FROM 'string' OR octet_length(trim(e->>'text')) NOT BETWEEN 1 AND 5000) THEN RAISE EXCEPTION 'invalid_question'; END IF;
  IF NOT EXISTS(SELECT FROM routes WHERE code=e->>'route') AND (SELECT count(*) FROM routes)>=100 THEN
   DELETE FROM routes t WHERE t.code IN (SELECT a.code FROM routes a WHERE a.updated_at<now()-interval '24 hours' AND NOT EXISTS(SELECT FROM commands c WHERE c.code=a.code) ORDER BY a.updated_at LIMIT 20);
   IF (SELECT count(*) FROM routes)>=100 THEN RAISE EXCEPTION 'route_capacity'; END IF;
  END IF;
  INSERT INTO routes(code,project) VALUES(e->>'route',e->>'project') ON CONFLICT(code) DO UPDATE SET project=excluded.project,updated_at=now();
  IF e->>'kind'='register' THEN RETURN jsonb_build_object('accepted',true); END IF;
  SELECT EXISTS(SELECT FROM public.outbox WHERE owner_id=own AND (key='operational:codex-attention:'||(e->>'id') OR (e->>'kind'<>'question' AND payload->'codexAttention'->>'route'=e->>'route' AND payload->'codexAttention'->>'kind'=e->>'kind' AND (payload->'codexAttention'->>'createdAt')::numeric>extract(epoch from now())-300))) INTO duplicate;
  IF NOT duplicate AND (SELECT count(*) FROM public.outbox WHERE owner_id=own AND payload ? 'codexAttention' AND (payload->'codexAttention'->>'createdAt')::numeric>extract(epoch from now())-60)<10 THEN
   notice:=CASE e->>'kind' WHEN 'approval' THEN 'Codex raised an approval request in '||(e->>'project')||'. Review approvals in Codex.' WHEN 'question' THEN 'Codex — '||(e->>'project')||COALESCE((SELECT ' / '||t.title FROM routes t WHERE code=e->>'route'),'')||E':\n'||coalesce(e->>'text','Please open this project in Codex to review the question.') ELSE '[setup test] The restricted Codex text bridge is ready.' END;
   INSERT INTO public.outbox(owner_id,id,key,channel,payload) VALUES(own,gen_random_uuid()::text,'operational:codex-attention:'||(e->>'id'),'text',jsonb_build_object('bubbles',jsonb_build_array(notice),'operational',true,'codexAttention',jsonb_build_object('route',e->>'route','kind',e->>'kind','event',e->>'id','createdAt',(e->>'createdAt')::numeric)));
  ELSIF NOT duplicate THEN RAISE EXCEPTION 'rate_limit_retry';
  END IF;
  RETURN jsonb_build_object('accepted',true,'duplicate',duplicate);
 ELSIF op='poll' THEN
  IF e<>jsonb_build_object('op','poll') THEN RAISE EXCEPTION 'invalid_poll'; END IF;
  FOR r IN SELECT * FROM commands WHERE (state='queued' OR (state='leased' AND lease_until<now())) AND created_at>now()-interval '1 hour' ORDER BY created_at LIMIT 3 FOR UPDATE SKIP LOCKED LOOP
   UPDATE commands SET state='leased',lease=gen_random_uuid()::text,lease_until=now()+interval '90 seconds' WHERE id=r.id RETURNING * INTO r;
   output:=output||jsonb_build_array(jsonb_build_object('id',r.id,'route',r.code,'body',r.body,'lease',r.lease));
  END LOOP;
  RETURN jsonb_build_object('accepted',true,'commands',output);
 ELSIF op='ack' THEN
  IF jsonb_typeof(e->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'lease') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'result') IS DISTINCT FROM 'string' OR EXISTS(SELECT FROM jsonb_object_keys(e) k WHERE k NOT IN ('op','id','lease','result')) OR (e->>'result') NOT IN ('queued','uncertain','rejected') OR NOT(e ?& ARRAY['id','lease','result']) THEN RAISE EXCEPTION 'invalid_ack'; END IF;
  SELECT c.*,t.project INTO r FROM commands c JOIN routes t ON t.code=c.code WHERE c.id=e->>'id' AND c.lease=e->>'lease' FOR UPDATE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_lease'; END IF;
  IF r.state<>'leased' THEN RETURN jsonb_build_object('accepted',true); END IF;
  UPDATE commands SET state=CASE WHEN e->>'result'='queued' THEN 'done' ELSE 'uncertain' END,lease_until=NULL WHERE id=r.id;
  SELECT id INTO STRICT own FROM public.owners;
  notice:=CASE e->>'result' WHEN 'queued' THEN COALESCE(r.receipt,'Your instructions are queued for Codex in '||r.project||'.') WHEN 'rejected' THEN 'I couldn’t route that instruction. Open the intended Codex chat to continue.' ELSE 'I couldn’t confirm whether Codex received that instruction. Please check the chat before sending it again.' END;
  INSERT INTO public.outbox(owner_id,id,key,channel,payload) VALUES(own,gen_random_uuid()::text,'operational:codex-command:'||r.id,'text',jsonb_build_object('bubbles',jsonb_build_array(notice),'operational',true)) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('accepted',true);
 END IF;
 RAISE EXCEPTION 'unsupported_operation';
END $$;
RESET ROLE;
COMMIT;
