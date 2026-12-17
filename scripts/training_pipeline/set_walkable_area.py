# setwalk.py <model id> <boundary json>: attach a walkable area to one library model (only that entry changes)
import sys,json,os
sys.dont_write_bytecode=True; A=r'C:\Users\vakka\Desktop\Namma-Space\scripts'; sys.path.insert(0,A); os.chdir(A); import admin_server as a
mid,src=sys.argv[1:]; d=json.load(open(src)); d['modelId']=mid; (a.APP/'boundaries'/f'{mid}.json').write_text(json.dumps(d),encoding='utf-8')
with (a.APP/'models.lock').open('a',encoding='utf-8') as lock, a.file_lock(lock,exclusive=True):
    p=a.APP/'models.json'; m=json.loads(p.read_text(encoding='utf-8')); e=[x for x in m['models'] if x['id']==mid]; assert len(e)==1; e[0]['boundaryConfig']=f'boundaries/{mid}.json'
    t=p.with_suffix('.walk.tmp'); t.write_text(json.dumps(m,indent=2)+'\n',encoding='utf-8'); t.replace(p); print('set',mid,'models',len(m['models']))
