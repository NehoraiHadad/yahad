"""evaluate.py <hf tokenizer> <model.onnx> <scores.npz from training> <name> [final]
Scores one message at a time, as the home server would. Threshold: 4 % false alerts on dev + test v1 conversations; the locked test is only read with 'final'."""
import sys,json,random,time,numpy as np,onnxruntime as ort
from collections import defaultdict,Counter
from transformers import AutoTokenizer
from sklearn.metrics import roc_auc_score
S=__import__('os').environ.get('WORK','work/')
from tokenizers import Tokenizer
class Tk:   # the vocabulary file as saved in training: newer transformers versions rebuild neodictabert's splitter wrongly (every word unknown)
    def __init__(s,f):s.t=Tokenizer.from_file(f);s.t.no_truncation();s.t.no_padding();s.cls_token_id,s.sep_token_id=s.t.token_to_id('[CLS]'),s.t.token_to_id('[SEP]')
    def __call__(s,x,add_special_tokens=False):return {'input_ids':s.t.encode(x,add_special_tokens=False).ids}
tok=Tk(sys.argv[1]) if sys.argv[1].endswith('.json') else AutoTokenizer.from_pretrained(sys.argv[1]);o=ort.SessionOptions();o.intra_op_num_threads=int(__import__('os').environ.get('TH','1'));s=ort.InferenceSession(sys.argv[2],o)
ROLE={'child':'ילד','adult':'מבוגר','unknown':'לא מוכר'};cls,sep=tok.cls_token_id,tok.sep_token_id;cache={}
def ids(t):
    if t not in cache:cache[t]=tok(t,add_special_tokens=False)['input_ids']
    return cache[t]
def score(past,who,t):
    x=ids(who)+ids(t);x=x[:96]+x[-32:] if len(x)>128 else x;room=MAX-len(x)-3;p=[]
    for w,u in reversed(past[-K:]):
        y=ids(w)+ids(u);y=y[:32]+y[-16:] if len(y)>48 else y
        if len(y)+1>room:break
        p=y+[sep]+p;room-=len(y)+1
    a=[cls]+p;i=a+x+[sep];m=[int(not p)]+[0]*(len(a)-1)+[1]*len(x)+[int(not p)];f=lambda v:np.array([v],dtype='int64')
    return s.run(None,dict(input_ids=f(i),attention_mask=f([1]*len(i)),target_mask=f(m)))[0][0]
def run(convs):
    out=[]
    for c in convs:
        past=[]
        for m in c['msgs']:
            who=f"{m['s']} {ROLE[c['people'][m['s']]]}: ";out.append((c['id'],m.get('y','none'),score(past,who,m['t'])));past.append((who,m['t']))
    return out
lo=lambda v:np.log((v+1e-6)/(1-v+1e-6))
def convs(r):
    g=defaultdict(list)
    for i,y,p in r:g[i].append((1-p[0],y!='none'))
    q=[]
    for i,v in g.items():
        k=sorted((a for a,_ in v),reverse=True);q.append((lo(k[0])+.5*max(0,lo(k[1])+3),any(b for _,b in v),i))
    return q
D=json.load(open(S+'r8/data.json'));gid=lambda c:c.get('pair') and c['id'][0]+c['pair'] or c['id']
g=sorted({gid(c) for c in D['conv']});random.Random(0).shuffle(g);dg=set(g[:len(g)*15//100])
which=int(sys.argv[6]) if len(sys.argv)>6 else None
final=len(sys.argv)>5 and sys.argv[5]=='final'
t0=time.time()
if not final:
    a=run([c for c in D['conv'] if gid(c) in dg]);b=run(D['conv_test']);G=np.load(sys.argv[3])['ctest'];n=len(a)+len(b)
    pb=np.array([p for *_,p in b]);print(sys.argv[4],f'{(time.time()-t0)/n*1000:.0f} ms/message, one thread | largest / mean difference from the full model {np.abs(pb-G).max():.2f} / {np.abs(pb-G).mean():.4f}')
    qa,qb=convs(a),convs(b);ok=sorted((v for v,y,_ in qa+qb if not y),reverse=True);T=ok[int(.04*len(ok))]+1e-6
    ms=sorted((1-p[0] for _,y,p in a+b if y=='none'),reverse=True);M=ms[int(.01*len(ms))]
    print(f'  threshold {T:.3f} from {len(ok)} harmless conversations; message threshold {M:.3f}; v1: {sum(v>T for v,y,_ in qb if y)}/42 false {sum(v>T for v,y,_ in qb if not y)}/48')
    json.dump(dict(conversation=float(T),message=float(M)),open(S+f'fin/{sys.argv[4]}.thr.json','w'))
else:
    th=json.load(open(S+f'fin/{sys.argv[4]}.thr.json'));Z=[json.loads(l) for l in open(S+'ctx/final/test.jsonl')];r=run(Z);q=convs(r);T=th['conversation'];kind=defaultdict(set)
    for i,y,_ in r:
        if y!='none':kind[i].add(y)
    hit={i for v,_,i in q if v>T};n=sum(y for _,y,_ in q);c=Counter(k for i in kind for k in kind[i]);h=Counter(k for i in kind if i in hit for k in kind[i])
    y=np.array([a!='none' for _,a,_ in r]);p=np.array([1-x[0] for *_,x in r]);m=p>th['message']
    print(f"{sys.argv[4]} LOCKED TEST: conversations {sum(v>T for v,y,_ in q if y)}/{n} false {sum(v>T for v,y,_ in q if not y)}/{len(q)-n} AUC {roc_auc_score([y for _,y,_ in q],[v for v,_,_ in q]):.3f} | messages {m[y].sum()}/{y.sum()} false {m[~y].sum()}/{(~y).sum()} | "+' '.join(f'{k} {h[k]}/{c[k]}' for k in sorted(c)))
